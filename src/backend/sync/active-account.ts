/** The account a desktop signs in as. */
import {
  createCurrentSettingsRepository,
  createCurrentUserRepository,
} from "../database/repositories/factory.js";
import { resolveDesktopAutoSessionUser } from "../auth/desktop-auto-session.js";

const ACTIVE_KEY = "desktop_active_user";

/** The user the desktop signs in as. Falls back to the usual single-user pick. */
export async function getActiveUserId(): Promise<string | null> {
  const users = await createCurrentUserRepository().listAll();
  if (users.length === 0) return null;
  const saved = await createCurrentSettingsRepository().get(ACTIVE_KEY);
  return resolveDesktopAutoSessionUser(users, saved)?.id ?? null;
}

export async function setActiveUserId(userId: string): Promise<void> {
  const user = await createCurrentUserRepository().findById(userId);
  if (!user) throw new Error("No such account");
  await createCurrentSettingsRepository().set(ACTIVE_KEY, userId);
}

/** Saved choice only, for the auto session route. */
export async function getSavedActiveUserId(): Promise<string | null> {
  return createCurrentSettingsRepository().get(ACTIVE_KEY);
}
