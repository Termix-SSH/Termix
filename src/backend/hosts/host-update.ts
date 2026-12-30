import { sshLogger, databaseLogger } from "../logging/logger.js";
import { followHostWrite } from "./follow-host-write.js";
import { PermissionManager } from "../rbac/permission-manager.js";
import {
  createCurrentHostResolutionRepository,
  createCurrentHostRepository,
  createCurrentHostDefaultsRepository,
} from "../database/repositories/factory.js";
import type { HostRow } from "../database/repositories/host-defaults-repository.js";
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
  hostMoved,
  type DefaultsContext,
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

type Refusal = { status: number; error: string };

/** Why a shared editor may not save this, or null. Drops what stays put. */
async function refuseSharedEdit(
  userId: string,
  ownerId: string,
  hostId: number,
  hostData: Record<string, unknown>,
  columns: Record<string, unknown>,
): Promise<Refusal | null> {
  const error =
    keepOwnerAuthPrivate(hostData, columns) ??
    (await sharedEditRefusal(userId, ownerId, hostId, columns));
  if (error) return { status: 403, error };
  // Where a host sits decides its defaults and shares, so it stays put.
  delete columns.folder;
  delete columns.parentHostId;
  return null;
}

/** Leaves the passwords an edit does not send, where they still belong. */
function keepUnsentSecrets(
  columns: Record<string, unknown>,
  hostData: Record<string, unknown>,
  stored: HostRow | undefined,
): void {
  if (!stored) return;
  // A host is read without its proxy password, so an edit that leaves it out
  // for the same proxy keeps the stored one.
  if (
    columns.useSocks5 &&
    !columns.socks5Password &&
    (columns.socks5Host ?? null) === (stored.socks5Host ?? null) &&
    Number(columns.socks5Port) === Number(stored.socks5Port) &&
    (columns.socks5Username ?? null) === (stored.socks5Username ?? null)
  ) {
    delete columns.socks5Password;
  }
  // The same for the saved password, while the sign in method stays.
  if (hostData.password === undefined && columns.authType === stored.authType) {
    delete columns.password;
  }
}

/** The logins for other protocols to write, or why they can't be. */
async function planProtocolLogins(
  ownerId: string,
  hostId: number,
  patch: ReturnType<typeof readProtocolAuthPayload>,
  isOwner: boolean,
): Promise<{ plan: PlannedProtocolAuth | null } | Refusal> {
  if (!patch) return { plan: null };
  try {
    return {
      plan: await planProtocolAuthWrite(ownerId, hostId, patch, { isOwner }),
    };
  } catch (error) {
    if (!(error instanceof ProtocolAuthWriteError)) throw error;
    return { status: error.status, error: error.message };
  }
}

/** Saves an edit for the owner or a shared editor, with the audit row. */
export async function saveHostEdit({
  userId,
  hostId: hostIdText,
  hostData,
  columns,
  protocolAuthPatch,
  requestMeta,
  batch,
}: {
  userId: string;
  hostId: string;
  hostData: Record<string, unknown>;
  columns: Record<string, unknown>;
  protocolAuthPatch: ReturnType<typeof readProtocolAuthPayload>;
  requestMeta: ReturnType<typeof getRequestMeta>;
  /**
   * A bulk edit reads the defaults once for all its hosts, and applies them
   * after the last one.
   */
  batch?: DefaultsContext;
}): Promise<Refusal | { host: Record<string, unknown> }> {
  const hostId = Number(hostIdText);
  const { hasAccess, isOwner } = await permissionManager.canAccessHost(
    userId,
    hostId,
    "edit",
  );
  if (!hasAccess) {
    sshLogger.warn("User does not have permission to update host", {
      operation: "host_update",
      hostId,
      userId,
    });
    return { status: 403, error: "Access denied" };
  }

  const hosts = createCurrentHostResolutionRepository();
  const hostRecord = await hosts.findHostUpdateState(hostId);
  if (!hostRecord) return { status: 404, error: "Host not found" };
  const ownerId = hostRecord.userId;

  if (typeof columns.socks5ProxyChain === "string") {
    columns.socks5ProxyChain = keepProxyChainPasswords(
      columns.socks5ProxyChain,
      hostRecord.socks5ProxyChain,
    );
  }
  if (!isOwner) {
    const refused = await refuseSharedEdit(
      userId,
      ownerId,
      hostId,
      hostData,
      columns,
    );
    if (refused) return refused;
  }
  const logins = await planProtocolLogins(
    ownerId,
    hostId,
    protocolAuthPatch,
    isOwner,
  );
  if ("error" in logins) return logins;
  const optionsError = await mergeStoredSshOptions(
    columns,
    hostData,
    hostId,
    ownerId,
    isOwner,
  );
  if (optionsError) return { status: 400, error: optionsError };

  const [stored] = await createCurrentHostDefaultsRepository().listHosts({
    hostIds: [hostId],
  });
  keepUnsentSecrets(columns, hostData, stored);
  columns.defaultOverrides = JSON.stringify(
    await applyHostDefaultsToWrite({
      ownerId,
      hostId,
      columns,
      body: hostData,
      stored,
      lockedKeys: isOwner ? [] : ["auth"],
      context: batch,
    }),
  );

  await createCurrentHostRepository().updateEncryptedForUser(
    ownerId,
    hostId,
    columns,
  );
  if (!batch) {
    await applyDefaultsAfterHostWrite(hostId, {
      moved: hostMoved(columns, stored),
      ownerId,
    });
  }
  if (logins.plan) await applyProtocolAuthPlan(ownerId, hostId, logins.plan);
  // A partial write that leaves the folder alone still follows its rules.
  const folder = columns.folder === undefined ? stored?.folder : columns.folder;
  await followHostWrite(ownerId, hostId, folder as string | null | undefined);

  const updated = await hosts.findHostById(hostId, ownerId);
  if (!updated) return { status: 404, error: "Host not found after update" };
  databaseLogger.success("SSH host updated", {
    operation: "host_update_success",
    userId,
    hostId,
  });
  await logAudit({
    userId,
    username: await getAuditUsername(userId),
    action: "update_host",
    resourceType: "host",
    resourceId: hostIdText,
    resourceName: String(hostData.name ?? hostData.ip),
    ipAddress: requestMeta.ipAddress,
    userAgent: requestMeta.userAgent,
    success: true,
  });
  return {
    host: await resolveHostCredentials(transformHostResponse(updated), userId),
  };
}
