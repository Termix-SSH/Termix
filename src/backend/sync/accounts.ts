/**
 * Accounts on a desktop. Each local user is one account: the plain local one,
 * or the replica of a linked server. Exactly one is active, and the app signs
 * in as it. Switching only changes which user the desktop auto session picks,
 * so no data is shared between accounts.
 */

import crypto from "crypto";
import {
  createCurrentRoleRepository,
  createCurrentUserRepository,
} from "../database/repositories/factory.js";
import { AuthManager } from "../auth/auth-manager.js";
import { getActiveUserId, setActiveUserId } from "./active-account.js";

interface DesktopAccount {
  id: string;
  username: string;
  isAdmin: boolean;
  active: boolean;
}

export async function listAccounts(): Promise<DesktopAccount[]> {
  const users = await createCurrentUserRepository().listAll();
  const active = await getActiveUserId();
  return users.map((user) => ({
    id: user.id,
    username: user.username,
    isAdmin: !!user.isAdmin,
    active: user.id === active,
  }));
}

/** A new empty account for another server to be linked to. */
export async function createAccount(): Promise<string> {
  const users = createCurrentUserRepository();
  const id = crypto.randomUUID();
  await users.create({
    id,
    username: `server-${id.slice(0, 8)}`,
    passwordHash: "",
    isAdmin: true,
  });
  try {
    await createCurrentRoleRepository().assignRoleNameToUser({
      userId: id,
      roleName: "admin",
      grantedBy: id,
    });
  } catch {
    // The account still works; admin is also set on the user row.
  }
  await AuthManager.getInstance().registerUser(id);
  return id;
}

/** Deletes an account and everything it owns. The last account stays. */
export async function removeAccount(userId: string): Promise<void> {
  const users = await createCurrentUserRepository().listAll();
  if (users.length <= 1) throw new Error("The last account cannot be removed");
  const active = await getActiveUserId();
  const { deleteUserAndRelatedData } =
    await import("../users/delete-user-data.js");
  await deleteUserAndRelatedData(userId);
  if (active === userId) {
    const next = users.find((user) => user.id !== userId);
    if (next) await setActiveUserId(next.id);
  }
}
