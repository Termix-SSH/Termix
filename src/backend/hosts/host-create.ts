import { sshLogger, databaseLogger } from "../logging/logger.js";
import { getErrorMessage } from "../utils/error-message.js";
import { applyFolderAccessRules } from "../rbac/folder-access-inheritance.js";
import { createCurrentHostRepository } from "../database/repositories/factory.js";
import {
  logAudit,
  getAuditUsername,
  type getRequestMeta,
} from "../audit/audit-logger.js";
import { resolveHostCredentials } from "./resolve-host-credentials.js";
import { emitInternalEvent } from "./internal-events.js";
import { transformHostResponse } from "./host-normalizers.js";
import {
  applyDefaultsAfterHostWrite,
  applyHostDefaultsToWrite,
} from "./defaults/index.js";
import {
  writeProtocolAuth,
  type readProtocolAuthPayload,
} from "./protocol-auth/protocol-auth.js";

/** Saves a new host: defaults, logins, folder shares and the audit row. */
export async function storeNewHost({
  userId,
  hostData,
  columns: sshDataObj,
  protocolAuthPatch,
  requestMeta,
}: {
  userId: string;
  hostData: Record<string, unknown>;
  columns: Record<string, unknown>;
  protocolAuthPatch: ReturnType<typeof readProtocolAuthPayload>;
  requestMeta: ReturnType<typeof getRequestMeta>;
}) {
  const { name, ip, port } = hostData;
  sshDataObj.defaultOverrides = JSON.stringify(
    await applyHostDefaultsToWrite({
      ownerId: userId,
      hostId: null,
      columns: sshDataObj,
      body: hostData,
    }),
  );
  // Host defaults may have supplied it.
  if (!sshDataObj.authType) {
    return {
      status: 400,
      error: "authType is required (password, key, credential, agent or none)",
    };
  }
  const result = await createCurrentHostRepository().createEncryptedForUser(
    userId,
    sshDataObj,
  );

  if (!result) {
    sshLogger.warn("No host returned after creation", {
      operation: "host_create",
      userId,
      name,
      ip,
      port,
    });
    return { status: 500, error: "Failed to create host" };
  }

  const createdHost = result;
  await applyDefaultsAfterHostWrite(createdHost.id as number);
  if (protocolAuthPatch) {
    await writeProtocolAuth(
      userId,
      createdHost.id as number,
      protocolAuthPatch,
      { isOwner: true },
    );
  }

  // Standing folder shares apply to the newcomer.
  try {
    await applyFolderAccessRules(createdHost.id, userId!, createdHost.folder);
  } catch (folderAccessError) {
    sshLogger.warn("Failed to inherit folder access on host create", {
      operation: "host_create_folder_access",
      hostId: createdHost.id,
      error: getErrorMessage(folderAccessError),
    });
  }
  const baseHost = transformHostResponse(createdHost);

  const resolvedHost =
    (await resolveHostCredentials(baseHost, userId)) || baseHost;
  databaseLogger.success("SSH host created", {
    operation: "host_create_success",
    userId,
    hostId: createdHost.id as number,
    name,
  });

  const { ipAddress: chIp, userAgent: chUa } = requestMeta;
  await logAudit({
    userId,
    username: await getAuditUsername(userId),
    action: "create_host",
    resourceType: "host",
    resourceId: String(createdHost.id),
    resourceName: String(name ?? ip),
    ipAddress: chIp,
    userAgent: chUa,
    success: true,
  });

  emitInternalEvent("host_added", userId, createdHost.id as number, {
    name: String(name ?? ip),
  });

  return { hostId: createdHost.id as number, host: resolvedHost };
}
