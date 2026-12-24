import type { Response } from "express";
import { AuthManager } from "../auth/auth-manager.js";
import { DataCrypto } from "../crypto/data-crypto.js";
import { createCurrentUserRepository } from "./repositories/factory.js";
import type { UserRecord } from "./repositories/user-repository.js";

/**
 * The user behind an export or import, with their data key open. Answers the
 * request and returns null when that can't be.
 */
export async function userWithOpenData(
  userId: string,
  res: Response,
): Promise<UserRecord | null> {
  const user = await createCurrentUserRepository().findById(userId);
  if (!user) {
    res.status(404).json({ error: "User not found" });
    return null;
  }
  if (DataCrypto.getUserDataKey(userId)) return user;
  if (!user.isExternal) {
    res
      .status(403)
      .json({ error: "User data is locked. Please log in again." });
    return null;
  }
  await AuthManager.getInstance().authenticateExternalUser(userId);
  if (DataCrypto.getUserDataKey(userId)) return user;
  res
    .status(403)
    .json({ error: "Failed to unlock user data with SSO credentials" });
  return null;
}
