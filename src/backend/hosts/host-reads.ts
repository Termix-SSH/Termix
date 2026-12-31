import { sshLogger } from "../logging/logger.js";
import { getErrorMessage } from "../utils/error-message.js";
import { PermissionManager } from "../rbac/permission-manager.js";
import { DataCrypto } from "../crypto/data-crypto.js";
import {
  createCurrentRbacAccessRepository,
  createCurrentRoleRepository,
  createCurrentHostResolutionRepository,
  createCurrentUserRepository,
} from "../database/repositories/factory.js";
import { loadSharedSshLogins } from "../rbac/shared-host-auth-resolver.js";
import { findUsableCredentials } from "./usable-credential.js";
import {
  resolveHostCredentials,
  type StoredHostLogins,
} from "./resolve-host-credentials.js";
import {
  sanitizeHostForRecipient,
  stripSensitiveFields,
  transformHostResponse,
} from "./host-normalizers.js";
import {
  attachHostPluginSettings,
  loadHostPluginSettings,
  withHostPluginSettings,
} from "./host-plugin-settings.js";
import { hostEditVersion } from "../edits/edit-version.js";
import { applyPersonalHostValues } from "./defaults/personal.js";
import {
  attachProtocolAuth,
  loadProtocolAuthSummaries,
  withProtocolAuth,
} from "./protocol-auth/protocol-auth.js";

const permissionManager = PermissionManager.getInstance();

/** Every host the user owns or has shared with them, safe to send. */
export async function listHostsForUser(userId: string) {
  const now = new Date().toISOString();

  const roleIds = await createCurrentRoleRepository().listUserRoleIds(userId);
  const accessEntries =
    await createCurrentRbacAccessRepository().listVisibleHostAccessEntries(
      userId,
      roleIds,
      now,
    );

  const rawData =
    await createCurrentHostResolutionRepository().listHostRowsForAccessList(
      userId,
      accessEntries,
    );

  const ownHosts = rawData.filter((row) => row.userId === userId);
  const sharedHosts = rawData.filter((row) => row.userId !== userId);

  const decryptedOwnHosts: Record<string, unknown>[] = [];
  const userDataKey = DataCrypto.getUserDataKey(userId);
  if (userDataKey) {
    for (const host of ownHosts) {
      try {
        decryptedOwnHosts.push(
          DataCrypto.decryptRecord("ssh_data", host, userId, userDataKey),
        );
      } catch (decryptError) {
        sshLogger.warn("Skipping host with invalid encrypted fields", {
          operation: "host_fetch_own_decrypt_failed",
          userId,
          hostId: host.id,
          error: getErrorMessage(decryptError),
        });
      }
    }
  }

  // One lookup for every owner rather than one per shared host.
  const ownerUsernames = new Map<string, string>();
  const ownerIds = Array.from(
    new Set(sharedHosts.map((host) => host.userId as string)),
  );
  if (ownerIds.length > 0) {
    try {
      const owners = await createCurrentUserRepository().listByIds(ownerIds);
      for (const owner of owners) {
        ownerUsernames.set(owner.id, owner.username ?? "");
      }
    } catch {
      // Falls through to an undefined ownerUsername below.
    }
  }

  const data = [...decryptedOwnHosts, ...sharedHosts];

  // Read once for the whole list. When that fails, each host asks by itself.
  const credentialIds = data
    .map((host) => host.credentialId)
    .filter((id): id is number => typeof id === "number");
  const stored: StoredHostLogins | undefined = await (
    sharedHosts.length > 0
      ? loadSharedSshLogins(userId, credentialIds).then((shared) => ({
          credentials: shared.credentials,
          shared,
        }))
      : findUsableCredentials(credentialIds, userId).then((credentials) => ({
          credentials,
        }))
  ).catch(() => undefined);

  const result = await Promise.all(
    data.map(async (row: Record<string, unknown>) => {
      const transformed = transformHostResponse(row);
      const baseHost = {
        ...transformed,
        isShared: !!row.isShared || !!transformed.sharedCopy,
        permissionLevel:
          row.permissionLevel || transformed.permissionLevel || undefined,
        sharedExpiresAt: row.expiresAt || undefined,
        ownerUsername: row.isShared
          ? ownerUsernames.get(row.userId as string) || undefined
          : transformed.ownerUsername,
      };

      const resolved =
        (await resolveHostCredentials(baseHost, userId, stored)) || baseHost;
      return resolved;
    }),
  );

  attachProtocolAuth(result, await loadProtocolAuthSummaries(result));
  const sanitized = result.map((host) =>
    host.isShared
      ? sanitizeHostForRecipient(
          host,
          host.permissionLevel as string | undefined,
        )
      : stripSensitiveFields(host),
  );

  // After sanitizing: the connect-level projection reduces a shared host
  // to an allowlist, which would drop this again. One query for the list.
  const pluginSettingsByHost = await loadHostPluginSettings(
    sanitized
      .map((host) => Number(host.id))
      .filter((id) => Number.isInteger(id)),
  );
  await applyPersonalHostValues(pluginSettingsByHost, userId).catch(() => {});
  await attachHostPluginSettings(sanitized, pluginSettingsByHost);

  return sanitized;
}

/** One host as this user may see it, or null when they may not. */
export async function readHostForUser(userId: string, hostId: string) {
  const hostResolutionRepository = createCurrentHostResolutionRepository();
  // Before the host: a version that is too old only asks twice.
  const editVersion = await hostEditVersion(Number(hostId));
  const host = await hostResolutionRepository.findHostByIdForUser(
    Number(hostId),
    userId,
  );

  if (host) {
    const result = transformHostResponse(host);
    const resolved = (await resolveHostCredentials(result, userId)) || result;

    return {
      ...(await withHostPluginSettings(
        await withProtocolAuth(stripSensitiveFields(resolved)),
      )),
      editVersion,
    };
  }

  // Not the owner: shared recipients get a sanitized view of the host.
  const accessInfo = await permissionManager.canAccessHost(
    userId,
    Number(hostId),
    "connect",
  );

  if (!accessInfo.hasAccess) {
    sshLogger.warn("SSH host not found", {
      operation: "host_fetch_by_id",
      hostId: parseInt(hostId),
      userId,
    });
    return null;
  }

  const ownerId = await hostResolutionRepository.findHostOwnerId(
    Number(hostId),
  );
  const sharedHost = ownerId
    ? await hostResolutionRepository.findHostById(Number(hostId), ownerId)
    : null;

  if (!sharedHost) {
    return null;
  }

  let ownerUsername: string | undefined;
  try {
    const owner = ownerId
      ? await createCurrentUserRepository().findById(ownerId)
      : null;
    ownerUsername = owner?.username ?? undefined;
  } catch {
    ownerUsername = undefined;
  }

  const sharedResult = {
    ...transformHostResponse(sharedHost),
    isShared: true,
    permissionLevel: accessInfo.permissionLevel,
    sharedExpiresAt: accessInfo.expiresAt || undefined,
    ownerUsername,
  };
  const resolvedSharedResult = await withProtocolAuth(
    (await resolveHostCredentials(sharedResult, userId)) || sharedResult,
  );

  const shared = await withHostPluginSettings(
    sanitizeHostForRecipient(resolvedSharedResult, accessInfo.permissionLevel),
    userId,
  );
  return ["edit", "manage"].includes(accessInfo.permissionLevel ?? "")
    ? { ...shared, editVersion }
    : shared;
}
