/** Removes shares that ran out, with the copies of secrets made for them. */
import {
  createCurrentAccessReviewRepository,
  createCurrentCredentialAccessRepository,
  createCurrentFolderAccessRepository,
  createCurrentRbacAccessRepository,
} from "../database/repositories/factory.js";
import { coreTimers } from "../schedule/timers.js";
import { pruneCredentialGrants, pruneHostGrants } from "./share-access.js";

export async function dropExpiredAccess(): Promise<void> {
  // Shares passed on by someone whose own share ran out go with it.
  const ended =
    await createCurrentRbacAccessRepository().deleteExpiredHostAccess();
  for (const hostId of new Set(ended.map((share) => share.hostId))) {
    await pruneHostGrants(
      hostId,
      ended.filter((share) => share.hostId === hostId),
    );
  }
  for (const id of await createCurrentCredentialAccessRepository().deleteExpired()) {
    await pruneCredentialGrants(id);
  }
  await createCurrentFolderAccessRepository().deleteExpired();
  await createCurrentAccessReviewRepository().deleteExpired();
}

export function startExpiredAccessCleanup(): void {
  coreTimers.every(60 * 1000, dropExpiredAccess, {
    id: "host_access_cleanup",
  });
}
