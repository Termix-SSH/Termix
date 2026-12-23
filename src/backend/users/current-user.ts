import { createCurrentUserRepository } from "../database/repositories/factory.js";
import type { UserRecord } from "../database/repositories/user-repository.js";
import { isActiveAdmin } from "../rbac/permission-manager.js";

export async function findCurrentUser(
  userId: string,
): Promise<UserRecord | null> {
  return createCurrentUserRepository().findById(userId);
}

export async function requireCurrentAdmin(
  userId: string,
): Promise<UserRecord | null> {
  const user = await findCurrentUser(userId);
  return isActiveAdmin(user) ? user : null;
}
