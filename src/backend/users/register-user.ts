import type { Request } from "express";
import { nanoid } from "nanoid";
import { authLogger } from "../logging/logger.js";
import { AuthManager } from "../auth/auth-manager.js";
import { hashPassword } from "../auth/passwords.js";
import { DatabaseSaveTrigger } from "../database/database-save-trigger.js";
import { logAudit, getRequestMeta } from "../audit/audit-logger.js";
import { isRestoring } from "../server-backup/restoring.js";
import {
  createCurrentRoleRepository,
  createCurrentUserRepository,
} from "../database/repositories/factory.js";

const authManager = AuthManager.getInstance();

/**
 * Creates a password account. The first one is the admin. Nothing is left
 * behind when its data key cannot be set up.
 */
export async function registerLocalUser(
  req: Request,
  username: string,
  password: string,
): Promise<{ isFirstUser: boolean } | { status: number; error: string }> {
  if (isRestoring()) {
    return { status: 409, error: "A backup is being restored on this server" };
  }
  const userRepository = createCurrentUserRepository();
  const existing = await userRepository.findByUsername(username);
  if (existing) {
    authLogger.warn("Registration failed - username exists", {
      operation: "user_register_failed",
      username,
      reason: "username_exists",
    });
    return { status: 409, error: "Username already exists" };
  }

  const password_hash = await hashPassword(password);
  const id = nanoid();

  const { isFirstUser } = await userRepository.createFirstLocalUser({
    id,
    username,
    passwordHash: password_hash,
  });

  try {
    const defaultRoleName = isFirstUser ? "admin" : "user";
    const assigned = await createCurrentRoleRepository().assignRoleNameToUser({
      userId: id,
      roleName: defaultRoleName,
      grantedBy: id,
    });

    if (!assigned) {
      authLogger.warn("Default role not found during user registration", {
        operation: "assign_default_role",
        userId: id,
        roleName: defaultRoleName,
      });
    }
  } catch (roleError) {
    authLogger.error("Failed to assign default role", roleError, {
      operation: "assign_default_role",
      userId: id,
    });
  }

  try {
    await authManager.registerUser(id, password);
  } catch (encryptionError) {
    await userRepository.delete(id);
    authLogger.error(
      "Failed to setup user encryption, user creation rolled back",
      encryptionError,
      {
        operation: "user_create_encryption_failed",
        userId: id,
      },
    );
    return {
      status: 500,
      error: "Failed to setup user security - user creation cancelled",
    };
  }

  try {
    await DatabaseSaveTrigger.forceSave("user_create_explicit_save");
  } catch (saveError) {
    authLogger.error("Failed to persist user to disk", saveError, {
      operation: "user_create_save_failed",
      userId: id,
    });
  }

  authLogger.success("User registration successful", {
    operation: "user_register_success",
    userId: id,
    username,
    isAdmin: isFirstUser,
  });

  const { ipAddress, userAgent } = getRequestMeta(req);
  await logAudit({
    userId: id,
    username,
    action: "create_user",
    resourceType: "user",
    resourceId: id,
    resourceName: username,
    ipAddress,
    userAgent,
    success: true,
  });

  return { isFirstUser };
}
