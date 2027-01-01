/**
 * Finds or creates the user behind an external sign-in (OIDC, LDAP, a
 * plugin's provider). Every login method gets the same rules:
 *
 *   - the allowed-users list is checked on every sign-in, new user or not
 *   - the first user ever becomes admin and skips the list
 *   - anyone else is only created when SSO auto-provisioning is on
 *   - an admin group, when the provider reports one, keeps admin in step
 *   - a mapped role set, when the provider reports one, keeps roles in step
 */

import {
  DISABLED_REASON_PENDING,
  externalSignupApprovalRequired,
} from "./user-access-settings.js";
import { nanoid } from "nanoid";
import { authLogger } from "../logging/logger.js";
import { logAudit } from "../audit/audit-logger.js";
import { AuthManager } from "./auth-manager.js";
import { PermissionManager } from "../rbac/permission-manager.js";
import { takeRoleFromUser } from "../rbac/role-grants.js";
import { AccountError, takeAdminAway } from "./account-lifecycle.js";
import { afterAdminStatusChange } from "./admin-status.js";
import {
  createCurrentRoleRepository,
  createCurrentSettingsRepository,
  createCurrentUserAuthRepository,
  createCurrentUserRepository,
} from "../database/repositories/factory.js";
import type { UserRecord } from "../database/repositories/user-repository.js";
import { isExternalUserAllowed } from "./allowed-users.js";
import { LoginMethodError, type VerifiedIdentity } from "./types.js";

type ExternalIdentity = Extract<VerifiedIdentity, { kind: "external" }>;

/** The admin setting that turns external auto-provisioning on. */
export const EXTERNAL_AUTO_PROVISION_KEY = "external_auto_provision";

/** SSO auto-provisioning: the admin setting, or EXTERNAL_ALLOW_REGISTRATION. */
async function isExternalProvisioningAllowed(): Promise<boolean> {
  try {
    if (
      await createCurrentSettingsRepository().getBoolean(
        EXTERNAL_AUTO_PROVISION_KEY,
        false,
      )
    ) {
      return true;
    }
  } catch {
    // fall through to the environment
  }
  // OIDC_ALLOW_REGISTRATION is the 2.9 name. Installs that set it still
  // work, so it stays until a release that says to rename it.
  const allow =
    process.env.EXTERNAL_ALLOW_REGISTRATION ??
    process.env.OIDC_ALLOW_REGISTRATION ??
    "";
  return allow.trim().toLowerCase() === "true";
}

/** Whether a new external account has to wait for an admin first. */
function isApprovalRequired(): boolean {
  return externalSignupApprovalRequired();
}

function isAllowed(identity: ExternalIdentity): boolean {
  if (!identity.allowedUsers) return true;
  const email = identity.email ?? undefined;
  return (
    isExternalUserAllowed(identity.allowedUsers, identity.subject, email) ||
    (!!identity.legacyIdentifier &&
      isExternalUserAllowed(
        identity.allowedUsers,
        identity.legacyIdentifier,
        email,
      ))
  );
}

const SYSTEM_ROLE_NAMES = new Set(["admin", "user"]);

/**
 * Whether the provider says this user is an admin. An explicit admin claim
 * wins; otherwise a role map that manages "admin" decides.
 */
function adminFromIdentity(identity: ExternalIdentity): boolean | undefined {
  if (identity.isAdmin !== undefined) return identity.isAdmin;
  if (identity.roleSync?.managed.includes("admin")) {
    return identity.roleSync.desired.includes("admin");
  }
  return undefined;
}

export async function syncAdmin(
  user: UserRecord,
  isAdmin: boolean,
): Promise<UserRecord> {
  if (!!user.isAdmin === isAdmin) return user;
  const save = () => createCurrentUserRepository().update(user.id, { isAdmin });
  const updated =
    (await (isAdmin
      ? save()
      : takeAdminAway(user.id, "Cannot remove the last admin", save))) ?? user;
  try {
    await createCurrentRoleRepository().switchUserRoleName({
      userId: user.id,
      addRoleName: isAdmin ? "admin" : "user",
      removeRoleName: isAdmin ? "user" : "admin",
      grantedBy: user.id,
    });
  } catch {
    // Roles follow on the next sign-in; the admin flag itself is saved.
  }
  await afterAdminStatusChange(user.id, isAdmin);
  authLogger.info("Admin status synced from the identity provider", {
    operation: "external_admin_sync",
    userId: user.id,
    isAdmin,
  });
  return updated;
}

/** Like syncAdmin, but the last admin stays one. */
export async function followAdmin(
  user: UserRecord,
  isAdmin: boolean,
): Promise<UserRecord> {
  try {
    return await syncAdmin(user, isAdmin);
  } catch (error) {
    if (!(error instanceof AccountError)) throw error;
    authLogger.warn("The last admin stays one against the provider", {
      operation: "external_admin_sync",
      userId: user.id,
    });
    return user;
  }
}

/**
 * Adds and removes the roles a provider's group map manages. Roles assigned
 * by hand, and roles outside the map, are never touched.
 */
export async function applyRoleSync(
  userId: string,
  roleSync: { desired: string[]; managed: string[] },
): Promise<void> {
  // System roles follow the admin flag, never the map directly.
  const desired = new Set(
    roleSync.desired.filter((name) => !SYSTEM_ROLE_NAMES.has(name)),
  );
  const managed = new Set(
    roleSync.managed.filter((name) => !SYSTEM_ROLE_NAMES.has(name)),
  );
  const roleRepository = createCurrentRoleRepository();
  const currentRoles = await roleRepository.listUserRoles(userId);
  const currentNames = new Set(currentRoles.map((role) => role.roleName));

  const toAdd = [...desired].filter((name) => !currentNames.has(name));
  const toRemove = currentRoles.filter(
    (role) => managed.has(role.roleName) && !desired.has(role.roleName),
  );

  for (const roleName of toAdd) {
    const assigned = await roleRepository.assignRoleNameToUser({
      userId,
      roleName,
      grantedBy: userId,
    });
    if (!assigned) {
      authLogger.warn("Role map references a role that does not exist", {
        operation: "external_role_map_missing_role",
        userId,
        roleName,
      });
    }
  }
  for (const role of toRemove) {
    await takeRoleFromUser(role.roleId, userId);
  }

  if (toAdd.length > 0 || toRemove.length > 0) {
    authLogger.info("Roles synced from provider group membership", {
      operation: "external_role_map_sync",
      userId,
      added: toAdd,
      removed: toRemove.map((role) => role.roleName),
    });
    PermissionManager.getInstance().invalidateUserPermissionCache(userId);
  }
}

/** Turns a new account off until an admin approves it, and says so. */
async function markPendingApproval(
  user: UserRecord,
  provider: string,
): Promise<UserRecord> {
  const updated =
    (await createCurrentUserRepository().update(user.id, {
      disabledAt: new Date().toISOString(),
      disabledReason: DISABLED_REASON_PENDING,
    })) ?? user;
  await logAudit({
    userId: user.id,
    username: user.username,
    action: "user_pending_approval",
    resourceType: "user",
    resourceId: user.id,
    resourceName: user.username,
    details: JSON.stringify({ provider }),
    success: true,
  });
  return updated;
}

async function findLinkedUser(
  identity: ExternalIdentity,
): Promise<UserRecord | null> {
  const linked = await createCurrentUserAuthRepository().findIdentity(
    identity.provider,
    identity.subject,
  );
  if (!linked) return null;
  return createCurrentUserRepository().findById(linked.userId);
}

/**
 * The first external sign in of someone a provisioning plugin made an account
 * for: the account is matched on the provider's verified email and the sign
 * in is linked to it. Only accounts a plugin made, with no password and no
 * linked sign in yet, are matched, so no existing account can be taken over.
 */
async function claimManagedAccount(
  identity: ExternalIdentity,
): Promise<UserRecord | null> {
  const email = identity.email?.trim().toLowerCase();
  if (!email) return null;
  const user = await createCurrentUserRepository().findByEmail(email);
  if (!user?.managedBy || (user.passwordHash ?? "").trim() !== "") return null;
  const auth = createCurrentUserAuthRepository();
  if ((await auth.listIdentitiesForUser(user.id)).length > 0) return null;

  await auth.linkIdentity({
    userId: user.id,
    providerId: identity.provider,
    subject: identity.subject,
    email,
  });
  await logAudit({
    userId: user.id,
    username: user.username,
    action: "link_external_identity",
    resourceType: "user",
    resourceId: user.id,
    resourceName: user.username,
    details: JSON.stringify({
      provider: identity.provider,
      managedBy: user.managedBy,
      matchedOn: "email",
    }),
    success: true,
  });
  authLogger.info("Linked a first sign in to a provisioned account", {
    operation: "external_managed_account_claimed",
    userId: user.id,
    provider: identity.provider,
  });
  return user;
}

/**
 * Makes an account for a provisioning plugin, with no password and no
 * session: the user role, a data key and the plugin as its manager. The
 * username and email must be free.
 */
export async function provisionManagedAccount(input: {
  managedBy: string;
  username: string;
  displayName?: string | null;
  email?: string | null;
}): Promise<UserRecord> {
  const users = createCurrentUserRepository();
  const id = nanoid();
  const user = await users.create({
    id,
    username: input.username,
    passwordHash: "",
    isAdmin: false,
    displayName: input.displayName ?? null,
    email: input.email ?? null,
    managedBy: input.managedBy,
  });
  try {
    await createCurrentRoleRepository().assignRoleNameToUser({
      userId: id,
      roleName: "user",
      grantedBy: id,
    });
    await AuthManager.getInstance().registerUser(id);
  } catch (error) {
    await users.delete(id);
    throw error;
  }
  return user;
}

/**
 * A username nobody else has. An identity provider's display name must never
 * give an SSO account the same username as a local one, such as "admin".
 */
async function freeUsername(
  wanted: string,
  selfId: string | null,
): Promise<string> {
  const users = createCurrentUserRepository();
  let candidate = wanted;
  for (let attempt = 0; attempt < 5; attempt++) {
    const holder = await users.findByUsername(candidate);
    if (!holder || holder.id === selfId) return candidate;
    candidate = `${wanted}-${nanoid(4)}`;
  }
  return `${wanted}-${nanoid(10)}`;
}

/** Null when it had to be the first account and someone else was quicker. */
async function createUser(
  identity: ExternalIdentity,
  onlyAsFirst: boolean,
): Promise<UserRecord | null> {
  const users = createCurrentUserRepository();
  const id = nanoid();
  const created = await users.createFirstSsoUser({
    id,
    username: await freeUsername(identity.name || identity.subject, null),
    passwordHash: "",
    isAdmin: !!adminFromIdentity(identity),
  });
  if (onlyAsFirst && !created.isFirstUser) {
    await users.delete(id);
    return null;
  }

  try {
    const assigned = await createCurrentRoleRepository().assignRoleNameToUser({
      userId: id,
      roleName: created.user.isAdmin ? "admin" : "user",
      grantedBy: id,
    });
    if (!assigned) {
      authLogger.warn("Default role not found for a provisioned user", {
        operation: "external_default_role",
        userId: id,
      });
    }
  } catch (roleError) {
    authLogger.error("Failed to assign a default role", roleError, {
      operation: "external_default_role",
      userId: id,
    });
  }

  try {
    await AuthManager.getInstance().registerUser(id);
    // Without its sign in nobody could ever use the account.
    await createCurrentUserAuthRepository().linkIdentity({
      userId: id,
      providerId: identity.provider,
      subject: identity.subject,
      email: identity.email,
    });
  } catch (setupError) {
    await users.delete(id);
    authLogger.error(
      "Failed to set up a provisioned user, user removed",
      setupError,
      { operation: "external_user_create_failed", userId: id },
    );
    throw new LoginMethodError(
      "Failed to setup user security - user creation cancelled",
      500,
      "setup_failed",
    );
  }

  return created.user;
}

async function assertMayProvision(identity: ExternalIdentity): Promise<void> {
  if (!isAllowed(identity)) {
    authLogger.warn("External user not in the allowed list", {
      operation: "external_user_not_allowed",
      provider: identity.provider,
    });
    throw new LoginMethodError("User not allowed", 403, "user_not_allowed");
  }
  if (!(await isExternalProvisioningAllowed())) {
    authLogger.warn("External sign-in refused, provisioning is off", {
      operation: "external_registration_disabled",
      provider: identity.provider,
    });
    throw new LoginMethodError(
      "You have no Termix account yet. Ask an admin to turn on Auto-create external accounts.",
      403,
      "registration_disabled",
    );
  }
}

async function provisionUser(identity: ExternalIdentity): Promise<UserRecord> {
  if ((await createCurrentUserRepository().countAll()) === 0) {
    const first = await createUser(identity, true);
    if (first) return first;
  }
  await assertMayProvision(identity);
  const user = await createUser(identity, false);
  if (!user) throw new Error("The account could not be made");
  return isApprovalRequired()
    ? markPendingApproval(user, identity.provider)
    : user;
}

// One new account at a time: the same person signing in from two tabs at once
// gets one account, not two.
let lastNewAccount: Promise<unknown> = Promise.resolve();
function findOrCreateUser(
  identity: ExternalIdentity,
): Promise<{ user: UserRecord; isNew: boolean }> {
  const work = async () => {
    const known =
      (await findLinkedUser(identity)) ?? (await claimManagedAccount(identity));
    return known
      ? { user: known, isNew: false }
      : { user: await provisionUser(identity), isNew: true };
  };
  const mine = lastNewAccount.then(work, work);
  lastNewAccount = mine;
  return mine;
}

export async function findOrProvisionExternalUser(
  identity: ExternalIdentity,
): Promise<UserRecord> {
  const linked = await findLinkedUser(identity);
  const found = linked
    ? { user: linked, isNew: false }
    : await findOrCreateUser(identity);
  let { user } = found;

  if (!found.isNew) {
    if (!isAllowed(identity)) {
      authLogger.warn("External user not in the allowed list", {
        operation: "external_user_not_allowed_existing",
        provider: identity.provider,
        userId: user.id,
      });
      throw new LoginMethodError("User not allowed", 403, "user_not_allowed");
    }

    // A user who also has a password picked their own username; leave it.
    // A provisioning plugin owns the username of an account it made.
    const isDualAuth = !!user.passwordHash && user.passwordHash.trim() !== "";
    if (
      !isDualAuth &&
      !user.managedBy &&
      identity.name &&
      user.username !== identity.name
    ) {
      // Taken by someone else: keep the name the account already has.
      const holder = await createCurrentUserRepository().findByUsername(
        identity.name,
      );
      if (!holder || holder.id === user.id) {
        user =
          (await createCurrentUserRepository().update(user.id, {
            username: identity.name,
          })) ?? user;
      }
    }

    const wantsAdmin = adminFromIdentity(identity);
    if (wantsAdmin !== undefined) user = await followAdmin(user, wantsAdmin);
  }

  if (identity.roleSync) {
    try {
      await applyRoleSync(user.id, identity.roleSync);
    } catch (roleSyncError) {
      authLogger.error("Failed to sync roles from provider", roleSyncError, {
        operation: "external_role_map_sync_failed",
        userId: user.id,
      });
    }
  }

  return user;
}
