import { DataCrypto } from "../crypto/data-crypto.js";
import type { AuthOverrideProtocol } from "../../types/auth-protocols.js";
import { isAuthOverrideProtocol } from "../hosts/protocol-auth/registry.js";
import {
  createCurrentHostResolutionRepository,
  createCurrentRbacAccessRepository,
  createCurrentRoleRepository,
  createCurrentSharedFolderAuthOverrideRepository,
  createCurrentSharedHostAuthOverrideRepository,
} from "../database/repositories/factory.js";
import type {
  HostResolutionCredentialRecord,
  HostResolutionHostRecord,
} from "../database/repositories/host-resolution-repository.js";
import { getSshAuthProvider } from "../hosts/connect/auth-provider-registry.js";
import { ensureCoreSshAuthProviders } from "../hosts/connect/core-providers.js";
import {
  findUsableCredential,
  findUsableCredentials,
} from "../hosts/usable-credential.js";
import {
  closestFolderLogin,
  type FolderLogin,
} from "../database/repositories/shared-folder-auth-override-repository.js";
import type { CredentialIdsByProtocol } from "../database/repositories/shared-host-auth-override-repository.js";
import {
  SharedHostSecretsManager,
  type SharedSecretData,
} from "./shared-host-secrets-manager.js";

type RecipientSharedHostAuthResolution =
  | {
      source: "personal-override";
      credentialId: number;
      credential: HostResolutionCredentialRecord;
      /** Set when the login comes from the folder, not the host itself. */
      folder?: string;
    }
  | {
      source: "owner-shared";
      authType: string;
      secret: SharedSecretData | null;
    }
  | { source: "secretless" }
  | { source: "required" };

/** What a recipient has stored for SSH on every host shared with them. */
export interface SharedSshLogins {
  overrides: Map<number, CredentialIdsByProtocol>;
  folders: FolderLogin[];
  ownerSecrets: Map<number, SharedSecretData>;
  credentials: Map<number, HostResolutionCredentialRecord>;
}

/**
 * Reads it once, for a list of hosts. `credentialIds` are the ones the hosts
 * themselves point at.
 */
export async function loadSharedSshLogins(
  userId: string,
  credentialIds: number[],
): Promise<SharedSshLogins> {
  const [overrides, folders, ownerSecrets] = await Promise.all([
    createCurrentSharedHostAuthOverrideRepository().listForUser(userId),
    createCurrentSharedFolderAuthOverrideRepository().listForUser(
      userId,
      "ssh",
    ),
    SharedHostSecretsManager.getInstance().listSecretsForUser(userId, "ssh"),
  ]);
  const wanted = [...credentialIds, ...folders.map((row) => row.credentialId)];
  for (const { ssh } of overrides.values()) if (ssh) wanted.push(ssh);
  return {
    overrides,
    folders,
    ownerSecrets,
    credentials: await findUsableCredentials(wanted, userId),
  };
}

export function requiresPersonalHostAuthentication(
  host: Pick<HostResolutionHostRecord, "credentialId" | "authType">,
  protocol: AuthOverrideProtocol,
): boolean {
  // Owner auth for a plugin protocol is snapshotted for every recipient, so
  // only SSH, which sits behind shareSshAuth, can leave one without auth.
  if (protocol !== "ssh") return false;
  if (host.credentialId) return true;
  ensureCoreSshAuthProviders();
  return !!getSshAuthProvider(host.authType ?? "none")?.requiresSecret;
}

/** Whether the owner's auth for this protocol is available to recipients. */
function isOwnerAuthShared(
  host: Pick<HostResolutionHostRecord, "shareSshAuth">,
  protocol: AuthOverrideProtocol,
): boolean {
  return protocol === "ssh" ? !!host.shareSshAuth : true;
}

/**
 * Applies the shared-host authentication precedence independently from any
 * transport: recipient override on the host, then on its folder, shared
 * owner auth, secretless auth, then "required".
 */
export async function resolveRecipientSharedHostAuthentication(
  host: HostResolutionHostRecord,
  hostId: number,
  userId: string,
  protocol: AuthOverrideProtocol,
  /** Only for SSH: what was read for the whole list this host is in. */
  stored?: SharedSshLogins,
): Promise<RecipientSharedHostAuthResolution> {
  if (!isAuthOverrideProtocol(protocol)) {
    throw new Error(`No plugin declares the ${String(protocol)} protocol`);
  }

  const usableCredential = async (id: number) =>
    stored
      ? (stored.credentials.get(id) ?? null)
      : findUsableCredential(id, userId);
  let overrideCredentialId: number | null = null;
  try {
    overrideCredentialId = stored
      ? (stored.overrides.get(hostId)?.[protocol] ?? null)
      : await createCurrentSharedHostAuthOverrideRepository().findCredentialId(
          hostId,
          userId,
          protocol,
        );
  } catch {
    // A missing/deleted override behaves like no personal credential.
  }

  if (overrideCredentialId) {
    const credential = await usableCredential(overrideCredentialId);
    if (credential) {
      return {
        source: "personal-override",
        credentialId: overrideCredentialId,
        credential,
      };
    }
  }

  try {
    const folderOverride = stored
      ? closestFolderLogin(stored.folders, host.folder)
      : await createCurrentSharedFolderAuthOverrideRepository().findClosest(
          userId,
          host.folder,
          protocol,
        );
    if (folderOverride) {
      const credential = await usableCredential(folderOverride.credentialId);
      if (credential) {
        return {
          source: "personal-override",
          credentialId: folderOverride.credentialId,
          credential,
          folder: folderOverride.folder,
        };
      }
    }
  } catch {
    // Same as a host override: an unreadable one counts as none.
  }

  const needsLogin = requiresPersonalHostAuthentication(host, protocol);
  if (isOwnerAuthShared(host, protocol)) {
    if (protocol === "ssh" && host.authType === "agent") {
      return {
        source: "owner-shared",
        authType: "agent",
        secret: null,
      };
    }

    try {
      const secretsManager = SharedHostSecretsManager.getInstance();
      let secret = stored
        ? (stored.ownerSecrets.get(hostId) ?? null)
        : await secretsManager.getSecretForUser(hostId, userId, protocol);
      if (!secret && (needsLogin || protocol !== "ssh")) {
        secret = await copyOwnerLogin(host.userId, hostId, userId, protocol);
      }

      if (secret) {
        return {
          source: "owner-shared",
          authType: secret.authType,
          secret,
        };
      }
    } catch {
      // An unreadable owner snapshot cannot expose the owner's auth.
    }
  }

  if (protocol === "ssh" && host.credentialId) {
    const credential = await usableCredential(host.credentialId);
    if (credential) {
      return {
        source: "personal-override",
        credentialId: host.credentialId,
        credential,
      };
    }
  }

  return { source: needsLogin ? "required" : "secretless" };
}

/**
 * No copy yet, most often because the share was made while this person was
 * signed out. Making one takes the owner's key.
 */
async function copyOwnerLogin(
  hostUserId: string,
  hostId: number,
  userId: string,
  protocol: AuthOverrideProtocol,
): Promise<SharedSecretData | null> {
  if (!DataCrypto.getUserDataKey(hostUserId)) return null;
  const hostAccessId = await findActiveHostAccessId(hostId, userId);
  if (hostAccessId === null) return null;
  const ownerId =
    await createCurrentHostResolutionRepository().findHostOwnerId(hostId);
  if (!ownerId) return null;
  const secretsManager = SharedHostSecretsManager.getInstance();
  await secretsManager.snapshotForUser(hostAccessId, hostId, userId, ownerId);
  return secretsManager.getSecretForUser(hostId, userId, protocol);
}

/** The grant id for this user's access to the host, direct or via a role. */
async function findActiveHostAccessId(
  hostId: number,
  userId: string,
): Promise<number | null> {
  const roleIds = await createCurrentRoleRepository().listUserRoleIds(userId);
  const access = await createCurrentRbacAccessRepository().findActiveHostAccess(
    hostId,
    userId,
    roleIds,
  );
  return access?.id ?? null;
}
