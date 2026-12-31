import {
  createCurrentHostRepository,
  createCurrentHostResolutionRepository,
  createCurrentRbacAccessRepository,
  createCurrentSshCredentialUsageRepository,
} from "../database/repositories/factory.js";
import { pluginEvents, TOPICS } from "../plugins/events.js";
import { recentActivity } from "../plugins/activity-provider.js";
import { sshLogger } from "../logging/logger.js";
import { moveToTrash, type DeleteOptions } from "../trash/trash.js";
import { emitInternalEvent } from "./internal-events.js";
import { getErrorMessage } from "../utils/error-message.js";

interface DeletedHost {
  id: number;
  name: string;
  /** Where it is in the trash, when it went there. */
  trashId: number | null;
}

/**
 * Deletes a host the user owns, with everything that hangs off it, into the
 * trash unless the options say otherwise. Shared by
 * the host editor's delete route and ctx.hosts.delete, so a plugin deleting a
 * host leaves exactly what a person deleting it would. Null when the host
 * does not exist or is not the user's.
 */
export async function deleteOwnedHost(
  userId: string,
  hostId: number,
  options: DeleteOptions = {},
): Promise<DeletedHost | null> {
  const host =
    await createCurrentHostResolutionRepository().findHostByIdForUser(
      hostId,
      userId,
    );
  if (!host) return null;

  const { items, undo } = await moveToTrash(userId, "host", [hostId], options);
  try {
    // Plugin rows tied to a host cascade on their refHost() foreign keys.
    await createCurrentSshCredentialUsageRepository().deleteByHostId(hostId);
    await recentActivity.deleteByHostId(hostId);
    await createCurrentRbacAccessRepository().deleteHostAccessForHost(hostId);
    await createCurrentHostRepository().deleteForUser(userId, hostId);
  } catch (error) {
    await undo();
    throw error;
  }

  const name = host.name ?? host.ip;
  emitInternalEvent("host_deleted", userId, hostId, { name });

  try {
    pluginEvents.emit(TOPICS.hostDeleted, { hostId, userId });
  } catch (err) {
    sshLogger.warn("Failed to publish host deletion event", {
      operation: "host_delete",
      hostId,
      error: getErrorMessage(err),
    });
  }

  return { id: hostId, name, trashId: items.get(hostId) ?? null };
}
