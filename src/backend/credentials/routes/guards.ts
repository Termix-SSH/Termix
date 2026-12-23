import { PermissionManager } from "../../rbac/permission-manager.js";
import { AuthManager } from "../../auth/auth-manager.js";

export function isNonEmptyString(val: unknown): val is string {
  return typeof val === "string" && val.trim().length > 0;
}

const authManager = AuthManager.getInstance();
export const permissionManager = PermissionManager.getInstance();
export const authenticateJWT = authManager.createAuthMiddleware();
export const requireDataAccess = authManager.createDataAccessMiddleware();
