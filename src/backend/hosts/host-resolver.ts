import { resolveDeviceLogin } from "./device-auth.js";
import { getErrorMessage } from "../utils/error-message.js";
import { parseSshOptions } from "./ssh-options.js";
import { findUsableCredential } from "./usable-credential.js";
import { resolveExternalSecretRefs } from "./external-secrets.js";
import { ConnectPolicyError } from "./connect-policy.js";
import {
  createCurrentHostResolutionRepository,
  createCurrentUserRepository,
} from "../database/repositories/factory.js";
import type { HostResolutionHostRecord } from "../database/repositories/host-resolution-repository.js";
import { logAudit } from "../audit/audit-logger.js";
import { systemLogger } from "../logging/logger.js";
import {
  loadSharedSshLogins,
  resolveRecipientSharedHostAuthentication,
  type SharedSshLogins,
} from "../rbac/shared-host-auth-resolver.js";
import type { HostAccessInfo } from "../rbac/permission-manager.js";
import {
  pickResolvedPassword,
  pickResolvedUsername,
  expandExternalUsername,
  loginKind,
} from "./credential-username.js";
import type { SSHHost } from "../../types/index.js";

const sshLogger = systemLogger;

/**
 * Resolve a host the client named by its sync identity.
 *
 * `id` is an autoincrement belonging to whichever database produced the row.
 * When the desktop app delegates a connection to a sync server, the two
 * sequences have no reason to agree, and resolving the client's id here lands
 * on whatever host happens to own that number, a different machine, with its
 * own address, credentials and host key. `syncId` is the same string on both
 * sides, so it names the host the user actually picked.
 *
 * Returns null when the sync id is unknown here, rather than falling back to
 * the numeric id: an unknown host is exactly the case where guessing picks the
 * wrong machine.
 */
export async function resolveHostBySyncId(
  syncId: string,
  userId: string,
  options: ResolveHostOptions = {},
): Promise<SSHHost | null> {
  // On a desktop two linked accounts can each hold a copy with this sync id,
  // so the caller's own copy comes first.
  const repository = createCurrentHostResolutionRepository();
  const hostId =
    (await repository.findHostIdBySyncIdForUser(syncId, userId)) ??
    (await repository.findHostIdBySyncId(syncId));
  if (hostId === null) return null;

  // Permissions, decryption, shared-host handling and auditing all belong to
  // the id-based path; this only decides which row it is pointed at.
  return resolveHostById(hostId, userId, options);
}

interface ResolveHostOptions {
  /**
   * A shared host the user can reach but has no login for comes back without
   * one and with `loginRequired: true`, instead of null.
   */
  allowMissingLogin?: boolean;
  /** For a caller that reads the plugin settings of many hosts itself. */
  withoutPluginSettings?: boolean;
}

/**
 * The fields a transport provider (the relay through a linked server) reads
 * to claim a host, for a host object a plugin built itself. Null when the
 * user may not connect to the host.
 */
export async function resolveHostOrigin(
  hostId: number,
  userId: string,
): Promise<{
  userId: string;
  syncId: string | null;
  connectionOrigin: "local" | "remote" | null;
  localOnly: boolean;
} | null> {
  const { PermissionManager } = await import("../rbac/permission-manager.js");
  const access = await PermissionManager.getInstance().canAccessHost(
    userId,
    hostId,
    "connect",
  );
  if (!access.hasAccess) return null;
  const origin =
    await createCurrentHostResolutionRepository().findHostOrigin(hostId);
  if (!origin) return null;
  const connectionOrigin =
    origin.connectionOrigin === "local" || origin.connectionOrigin === "remote"
      ? origin.connectionOrigin
      : null;
  return { ...origin, connectionOrigin };
}

/**
 * Resolve a host with its credentials server-side by hostId.
 * This avoids passing credentials through the frontend.
 */
export async function resolveHostById(
  hostId: number,
  userId: string,
  options: ResolveHostOptions = {},
): Promise<SSHHost | null> {
  const { PermissionManager } = await import("../rbac/permission-manager.js");
  const access = await PermissionManager.getInstance().canAccessHost(
    userId,
    hostId,
    "connect",
  );
  if (!access.hasAccess) return null;

  // Decrypt under the owner's DEK: shared hosts carry owner-encrypted fields
  // (socks5Password, inline auth, ...) that the requester's key cannot open.
  const repository = createCurrentHostResolutionRepository();
  const ownerId = (await repository.findHostOwnerId(hostId)) ?? userId;
  const host = await repository.findHostById(hostId, ownerId);
  return host && resolveStoredHost(host, ownerId, access, userId, options);
}

/**
 * resolveHostById for many hosts: what the user may reach and has stored is
 * read once. Not for opening a connection, it does not note that a grant was
 * used.
 */
export async function hostResolverFor(
  userId: string,
  hostIds: number[],
  options: ResolveHostOptions = {},
): Promise<(hostId: number) => Promise<SSHHost | null>> {
  const { PermissionManager } = await import("../rbac/permission-manager.js");
  const accessTo =
    await PermissionManager.getInstance().hostAccessChecker(userId);
  const rows = await createCurrentHostResolutionRepository().listHostsByIds(
    hostIds.filter((id) => accessTo(id).hasAccess),
  );
  const shared = await loadSharedSshLogins(
    userId,
    [...rows.values()].flatMap((row) => row.credentialId ?? []),
  );
  return async (hostId) => {
    const host = rows.get(hostId);
    if (!host) return null;
    const access = accessTo(hostId);
    return resolveStoredHost(
      host,
      host.userId,
      access,
      userId,
      options,
      shared,
    );
  };
}

async function resolveStoredHost(
  row: HostResolutionHostRecord,
  ownerId: string,
  access: HostAccessInfo,
  userId: string,
  options: ResolveHostOptions,
  shared?: SharedSshLogins,
): Promise<SSHHost | null> {
  const hostId = row.id;
  const host = row as Record<string, unknown>;

  // Admin bypass resolves like the owner would; every such access is audited.
  const ownerEquivalent = userId === ownerId || access.isAdminBypass === true;

  if (access.isAdminBypass && userId !== ownerId) {
    try {
      const admin = await createCurrentUserRepository().findById(userId);
      void logAudit({
        userId,
        username: admin?.username ?? "unknown",
        action: "admin_connect_host",
        resourceType: "host",
        resourceId: String(hostId),
        resourceName: (host.name as string) || (host.ip as string) || "",
        details: JSON.stringify({ ownerId }),
        success: true,
      });
    } catch {
      // never block resolution on audit bookkeeping
    }
  }

  if (!ownerEquivalent) {
    // Owner-only operational secrets are never shared.
    host.sudoPassword = null;
  }

  // Parse JSON fields
  if (typeof host.jumpHosts === "string" && host.jumpHosts) {
    try {
      host.jumpHosts = JSON.parse(host.jumpHosts as string);
    } catch {
      host.jumpHosts = [];
    }
  }
  // Stored as the text "true"/"false"; the string "false" is truthy and would
  // make the password provider skip password auth.
  host.forceKeyboardInteractive =
    String(host.forceKeyboardInteractive) === "true";
  host.sshOptions = parseSshOptions(host.sshOptions);
  if (typeof host.socks5ProxyChain === "string" && host.socks5ProxyChain) {
    try {
      host.socks5ProxyChain = JSON.parse(host.socks5ProxyChain as string);
    } catch {
      host.socks5ProxyChain = [];
    }
  }
  if (typeof host.portKnockSequence === "string" && host.portKnockSequence) {
    try {
      host.portKnockSequence = JSON.parse(host.portKnockSequence as string);
    } catch {
      host.portKnockSequence = [];
    }
  }

  let sharedAuthResolution: SharedAuthResolution | null | undefined;
  if (!ownerEquivalent) {
    sharedAuthResolution = await resolveRecipientSshAuth(
      host,
      hostId,
      userId,
      shared,
    );
    if (!sharedAuthResolution) {
      if (!options.allowMissingLogin) return null;
      // resolveRecipientSshAuth already cleared the owner's login.
      host.authType = "none";
      host.loginRequired = true;
      sharedAuthResolution = "secretless";
    }
    // The owner lent the login: it connects, but nothing may show it.
    host.loginLent = sharedAuthResolution === "shared-snapshot";
  } else {
    const effectiveCredentialId = host.credentialId as
      number | null | undefined;

    if (effectiveCredentialId) {
      try {
        const cred = (await findUsableCredential(
          effectiveCredentialId,
          ownerId,
        )) as Record<string, unknown> | null;

        if (cred) {
          host.password = pickResolvedPassword(host.password, cred.password);
          // Prefer the normalised private key; fall back to raw key field
          host.key = (cred.privateKey || cred.key) as string | null;
          host.keyPassword = cred.keyPassword;
          host.keyType = cred.keyType;
          // CA-signed certificate for cert-based auth
          (host as Record<string, unknown>).certPublicKey =
            cred.certPublicKey || null;
          host.username = pickResolvedUsername(
            host.username,
            cred.username,
            host.overrideCredentialUsername,
          );
          host.authType = loginKind(
            host.key,
            host.password,
            cred.authType as string | null,
          );
        }
      } catch (e) {
        sshLogger.warn("Failed to resolve credential for host", {
          operation: "host_resolver_credential",
          hostId,
          error: getErrorMessage(e, "Unknown"),
        });
      }
    }
  }

  // A login kept on this desktop beats the one synced for a shared host.
  const deviceLogin = await resolveDeviceLogin(host, userId, "ssh").catch(
    () => null,
  );
  if (deviceLogin) {
    host.password = deviceLogin.password;
    host.key = deviceLogin.privateKey || deviceLogin.key;
    host.keyPassword = deviceLogin.keyPassword;
    host.keyType = deviceLogin.keyType;
    host.certPublicKey = deviceLogin.certPublicKey || null;
    host.username = deviceLogin.username || host.username;
    host.authType = loginKind(host.key, host.password, deviceLogin.authType);
    host.credentialId = null;
    host.loginLent = false;
  }

  host.username = await expandExternalUsername(
    host.username as string | undefined,
    ownerEquivalent ? ownerId : userId,
  );

  // "op://..." references become real secrets here, once, for everyone
  // downstream. They resolve in the context of whoever owns the secret
  // fields: the owner for their own host, the recipient for an override.
  const secretsUserId =
    sharedAuthResolution === "recipient-override" ? userId : ownerId;
  try {
    await resolveExternalSecretRefs(
      host as Record<string, unknown>,
      secretsUserId,
    );
  } catch (error) {
    // Someone else's unlock prompt is no use to the person connecting.
    if (error instanceof ConnectPolicyError && secretsUserId !== userId) {
      throw new Error(
        "This host's login comes from a vault its owner has to unlock first",
      );
    }
    throw error;
  }

  if (options.withoutPluginSettings) return host as unknown as SSHHost;

  // Keyboard-interactive handlers run synchronously mid-handshake and can
  // only read their host settings from here.
  try {
    const { loadHostPluginSettings } =
      await import("./host-plugin-settings.js");
    const settings = (await loadHostPluginSettings([hostId])).get(hostId);
    if (settings) host.pluginSettings = settings;
  } catch (e) {
    sshLogger.warn("Failed to load plugin settings for host", {
      operation: "host_resolver_plugin_settings",
      hostId,
      error: getErrorMessage(e, "Unknown"),
    });
  }

  return host as unknown as SSHHost;
}

/**
 * Resolve SSH auth for a shared (non-owner) requester without exposing the
 * owner's password, key, or credential reference. A recipient-owned override
 * fully replaces the host auth. An owner-enabled shared snapshot is the
 * fallback; otherwise only secret-less auth types pass.
 */
type SharedAuthResolution =
  "recipient-override" | "shared-snapshot" | "shared-agent" | "secretless";

async function resolveRecipientSshAuth(
  host: Record<string, unknown>,
  hostId: number,
  userId: string,
  shared?: SharedSshLogins,
): Promise<SharedAuthResolution | null> {
  const ownerAuthHost = { ...host } as HostResolutionHostRecord;

  // The host row is decrypted under its owner's DEK so connection settings are
  // available. Remove owner SSH auth before resolving anything for a recipient.
  host.password = null;
  host.key = null;
  host.keyPassword = null;
  host.keyType = null;
  host.certPublicKey = null;
  host.credentialId = null;

  try {
    const resolution = await resolveRecipientSharedHostAuthentication(
      ownerAuthHost,
      hostId,
      userId,
      "ssh",
      shared,
    );

    if (resolution.source === "personal-override") {
      const credential = resolution.credential;
      host.password = credential.password;
      host.key = credential.privateKey || credential.key;
      host.keyPassword = credential.keyPassword;
      host.keyType = credential.keyType;
      host.certPublicKey = credential.certPublicKey || null;
      host.username = credential.username || host.username;
      host.authType = loginKind(host.key, host.password, credential.authType);
      return "recipient-override";
    }

    if (resolution.source === "owner-shared") {
      if (resolution.authType === "agent") {
        return "shared-agent";
      }
      const sharedAuth = resolution.secret;
      if (sharedAuth) {
        host.password = sharedAuth.password || null;
        host.key = sharedAuth.key || null;
        host.keyPassword = sharedAuth.keyPassword || null;
        host.keyType = sharedAuth.keyType || null;
        host.certPublicKey = sharedAuth.fields?.certPublicKey || null;
        host.username = pickResolvedUsername(
          host.username,
          sharedAuth.username,
          host.overrideCredentialUsername,
        );
        host.authType = loginKind(host.key, host.password, sharedAuth.authType);
        return "shared-snapshot";
      }
    }

    if (resolution.source === "secretless") {
      return "secretless";
    }
  } catch {
    // A missing/deleted override or snapshot behaves like unavailable auth.
  }

  return null;
}
