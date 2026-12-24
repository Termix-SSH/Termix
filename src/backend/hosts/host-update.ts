import { sshLogger, databaseLogger } from "../logging/logger.js";
import { getErrorMessage } from "../utils/error-message.js";
import { applyFolderAccessRules } from "../rbac/folder-access-inheritance.js";
import { PermissionManager } from "../rbac/permission-manager.js";
import {
  createCurrentHostResolutionRepository,
  createCurrentHostRepository,
  createCurrentHostDefaultsRepository,
} from "../database/repositories/factory.js";
import {
  logAudit,
  getAuditUsername,
  type getRequestMeta,
} from "../audit/audit-logger.js";
import { sharedEditRefusal } from "./shared-edit.js";
import { resolveHostCredentials } from "./resolve-host-credentials.js";
import {
  containsOwnerPrivateAuthUpdate,
  keepProxyChainPasswords,
  OWNER_PRIVATE_AUTH_FIELDS,
  OWNER_PRIVATE_SSH_OPTION_FIELDS,
  OWNER_PRIVATE_TERMINAL_CONFIG_FIELDS,
  transformHostResponse,
} from "./host-normalizers.js";
import {
  mergeStoredSshOptions,
  parseTerminalConfig,
} from "./host-terminal-fields.js";
import {
  applyDefaultsAfterHostWrite,
  applyHostDefaultsToWrite,
} from "./defaults/index.js";
import {
  applyProtocolAuthPlan,
  planProtocolAuthWrite,
  ProtocolAuthWriteError,
  type PlannedProtocolAuth,
  type readProtocolAuthPayload,
} from "./protocol-auth/protocol-auth.js";

const permissionManager = PermissionManager.getInstance();

/**
 * Shared editors work on the owner's real record, but the owner's SSH
 * authentication is private and can only be changed by that owner. Returns why
 * the edit is refused, or drops the private columns and returns null.
 */
function keepOwnerAuthPrivate(
  hostData: Record<string, unknown>,
  sshDataObj: Record<string, unknown>,
): string | null {
  if (containsOwnerPrivateAuthUpdate(hostData, "ssh")) {
    return "Only the host owner can change the host's SSH authentication";
  }

  const incomingTerminalConfig = parseTerminalConfig(hostData.terminalConfig);
  const protectedTerminalConfigField =
    OWNER_PRIVATE_TERMINAL_CONFIG_FIELDS.find((field) =>
      Object.prototype.hasOwnProperty.call(incomingTerminalConfig ?? {}, field),
    );
  const incomingSshOptions = parseTerminalConfig(hostData.sshOptions);
  const protectedSshOptionField = OWNER_PRIVATE_SSH_OPTION_FIELDS.find(
    (field) =>
      Object.prototype.hasOwnProperty.call(incomingSshOptions ?? {}, field),
  );
  if (protectedTerminalConfigField || protectedSshOptionField) {
    return "Only the host owner can change private SSH authentication settings";
  }

  for (const field of OWNER_PRIVATE_AUTH_FIELDS.ssh) {
    delete sshDataObj[field];
  }
  return null;
}

/** Shares that follow a host have to follow an edit of it too. */
async function followHostUpdate(
  hostId: number,
  ownerId: string,
  folder: string | null | undefined,
): Promise<void> {
  // A host that moved into a folder inherits that folder's standing shares.
  try {
    await applyFolderAccessRules(hostId, ownerId, folder);
  } catch (folderAccessError) {
    sshLogger.warn("Failed to inherit folder access on host update", {
      operation: "host_update_folder_access",
      hostId: hostId,
      error: getErrorMessage(folderAccessError),
    });
  }

  // Keep every recipient's re-encrypted secret snapshots in sync with
  // the updated host record.
  try {
    const { SharedHostSecretsManager } =
      await import("../rbac/shared-host-secrets-manager.js");
    await SharedHostSecretsManager.getInstance().resyncHost(hostId);
  } catch (resyncError) {
    sshLogger.warn("Failed to resync shared host secrets after update", {
      operation: "host_update_resync",
      hostId: hostId,
      error: getErrorMessage(resyncError),
    });
  }
}

/** Saves an edit for the owner or a shared editor, with the audit row. */
export async function saveHostEdit({
  userId,
  hostId,
  hostData,
  columns: sshDataObj,
  protocolAuthPatch,
  requestMeta,
  deferDefaults = false,
}: {
  userId: string;
  hostId: string;
  hostData: Record<string, unknown>;
  columns: Record<string, unknown>;
  protocolAuthPatch: ReturnType<typeof readProtocolAuthPayload>;
  requestMeta: ReturnType<typeof getRequestMeta>;
  /** A bulk edit applies the defaults once, after its last host. */
  deferDefaults?: boolean;
}) {
  const { name, ip } = hostData;
  const accessInfo = await permissionManager.canAccessHost(
    userId,
    Number(hostId),
    "edit",
  );

  if (!accessInfo.hasAccess) {
    sshLogger.warn("User does not have permission to update host", {
      operation: "host_update",
      hostId: parseInt(hostId),
      userId,
    });
    return { status: 403, error: "Access denied" };
  }

  const hostRecord =
    await createCurrentHostResolutionRepository().findHostUpdateState(
      Number(hostId),
    );

  if (!hostRecord) {
    sshLogger.warn("Host not found for update", {
      operation: "host_update",
      hostId: parseInt(hostId),
      userId,
    });
    return { status: 404, error: "Host not found" };
  }

  const ownerId = hostRecord.userId;
  if (typeof sshDataObj.socks5ProxyChain === "string") {
    sshDataObj.socks5ProxyChain = keepProxyChainPasswords(
      sshDataObj.socks5ProxyChain,
      hostRecord.socks5ProxyChain,
    );
  }

  if (!accessInfo.isOwner) {
    const refused = keepOwnerAuthPrivate(hostData, sshDataObj);
    if (refused) return { status: 403, error: refused };
    const notTheirs = await sharedEditRefusal(
      userId,
      ownerId,
      Number(hostId),
      sshDataObj,
    );
    if (notTheirs) return { status: 403, error: notTheirs };
    // Where a host sits decides its defaults and shares, so it stays put.
    delete sshDataObj.folder;
    delete sshDataObj.parentHostId;
  }

  let protocolAuthPlan: PlannedProtocolAuth | null = null;
  if (protocolAuthPatch) {
    try {
      protocolAuthPlan = await planProtocolAuthWrite(
        ownerId,
        Number(hostId),
        protocolAuthPatch,
        { isOwner: accessInfo.isOwner },
      );
    } catch (error) {
      if (error instanceof ProtocolAuthWriteError) {
        return { status: error.status, error: error.message };
      }
      throw error;
    }
  }

  const terminalFieldsError = await mergeStoredSshOptions(
    sshDataObj,
    hostData,
    Number(hostId),
    ownerId,
    accessInfo.isOwner,
  );
  if (terminalFieldsError) {
    return { status: 400, error: terminalFieldsError };
  }

  const storedRow = (
    await createCurrentHostDefaultsRepository().listHosts({
      hostIds: [Number(hostId)],
    })
  )[0];
  // A host is read without its proxy password, so an edit that leaves it out
  // for the same proxy keeps the stored one.
  if (
    storedRow &&
    sshDataObj.useSocks5 &&
    !sshDataObj.socks5Password &&
    (sshDataObj.socks5Host ?? null) === (storedRow.socks5Host ?? null) &&
    Number(sshDataObj.socks5Port) === Number(storedRow.socks5Port) &&
    (sshDataObj.socks5Username ?? null) === (storedRow.socks5Username ?? null)
  ) {
    delete sshDataObj.socks5Password;
  }
  sshDataObj.defaultOverrides = JSON.stringify(
    await applyHostDefaultsToWrite({
      ownerId,
      hostId: Number(hostId),
      columns: sshDataObj,
      body: hostData,
      stored: storedRow,
      lockedKeys: accessInfo.isOwner ? [] : ["auth"],
    }),
  );

  await createCurrentHostRepository().updateEncryptedForUser(
    ownerId,
    Number(hostId),
    sshDataObj,
  );
  if (!deferDefaults) {
    await applyDefaultsAfterHostWrite(Number(hostId), {
      moved:
        !!storedRow &&
        ((sshDataObj.folder !== undefined &&
          (sshDataObj.folder ?? null) !== (storedRow.folder ?? null)) ||
          (sshDataObj.parentHostId !== undefined &&
            (sshDataObj.parentHostId ?? null) !==
              (storedRow.parentHostId ?? null))),
      ownerId,
    });
  }
  if (protocolAuthPlan) {
    await applyProtocolAuthPlan(ownerId, Number(hostId), protocolAuthPlan);
  }

  await followHostUpdate(
    Number(hostId),
    ownerId,
    // A partial write that leaves the folder alone still follows its rules.
    (sshDataObj.folder === undefined
      ? storedRow?.folder
      : sshDataObj.folder) as string | null | undefined,
  );

  const updatedHost =
    await createCurrentHostResolutionRepository().findHostById(
      Number(hostId),
      ownerId,
    );

  if (!updatedHost) {
    sshLogger.warn("Updated host not found after update", {
      operation: "host_update",
      hostId: parseInt(hostId),
      userId,
    });
    return { status: 404, error: "Host not found after update" };
  }

  const baseHost = transformHostResponse(updatedHost);

  const resolvedHost =
    (await resolveHostCredentials(baseHost, userId)) || baseHost;
  databaseLogger.success("SSH host updated", {
    operation: "host_update_success",
    userId,
    hostId: parseInt(hostId),
  });

  const { ipAddress: uhIp, userAgent: uhUa } = requestMeta;
  await logAudit({
    userId,
    username: await getAuditUsername(userId),
    action: "update_host",
    resourceType: "host",
    resourceId: hostId,
    resourceName: String(name ?? ip),
    ipAddress: uhIp,
    userAgent: uhUa,
    success: true,
  });

  return { host: resolvedHost };
}
