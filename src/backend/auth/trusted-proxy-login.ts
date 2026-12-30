import type { Request } from "express";
import { authLogger } from "../logging/logger.js";
import { logAudit, getRequestMeta } from "../audit/audit-logger.js";
import { PermissionManager } from "../rbac/permission-manager.js";
import { takeRoleFromUser } from "../rbac/role-grants.js";
import {
  createCurrentRoleRepository,
  createCurrentUserAuthRepository,
  createCurrentUserRepository,
} from "../database/repositories/factory.js";
import type { UserRecord } from "../database/repositories/user-repository.js";
import { AuthManager } from "./auth-manager.js";
import type { JWTPayload } from "./auth-request.js";
import { readToken } from "./jwt.js";
import { parseUserAgent } from "./user-agent-parser.js";
import type { getTrustedProxyAuthConfig } from "./trusted-proxy-auth.js";
import { listExternalLoginMethods } from "./routes/auth-routes.js";
import { adminAddressRefused } from "../http/allowed-addresses.js";
import { recordLogin } from "./login-history.js";
import { syncSharedCredentialsForUserRoles } from "./session-issuer.js";
import { evaluateAuthPolicy } from "./policy.js";
import { assertAccountEnabled } from "./login-pipeline.js";
import { LoginMethodError } from "./types.js";
import { emitInternalEvent } from "../hosts/internal-events.js";

const authManager = AuthManager.getInstance();

type ProxyLogin =
  | { status: number; error: string }
  | {
      token: string;
      policy: Awaited<ReturnType<typeof evaluateAuthPolicy>>;
      userRecord: UserRecord;
    };

/**
 * Signs in the existing user a trusted proxy names, keeping the roles it maps
 * in step with the proxy's role header.
 */
export async function loginProxyUser(
  req: Request,
  config: ReturnType<typeof getTrustedProxyAuthConfig>,
  username: string,
  mappedRoles: string[],
): Promise<ProxyLogin> {
  const [externalMethods, userRecord] = await Promise.all([
    listExternalLoginMethods(),
    createCurrentUserRepository().findByUsername(username),
  ]);
  if (externalMethods.length > 0) {
    return {
      status: 409,
      error: "Proxy authentication cannot be used with OIDC",
    };
  }
  if (!userRecord) {
    return { status: 403, error: "Proxy user must already exist" };
  }
  try {
    assertAccountEnabled(userRecord);
  } catch (error) {
    if (!(error instanceof LoginMethodError)) throw error;
    return { status: error.status, error: error.message };
  }
  if (await adminAddressRefused(req, userRecord.id)) {
    return {
      status: 403,
      error: "Admin accounts can't sign in from this address",
    };
  }
  if (
    userRecord.isExternal ||
    (await createCurrentUserAuthRepository().hasSecondFactor(userRecord.id))
  ) {
    return {
      status: 409,
      error:
        "Proxy authentication cannot be used with OIDC or second factor users",
    };
  }

  const roleRepository = createCurrentRoleRepository();
  const managedRoles = new Set([...config.roleMap.values()].flat());
  for (const roleName of managedRoles) {
    if (!(await roleRepository.findRoleByName(roleName))) {
      authLogger.error("Trusted proxy role map references a missing role", {
        operation: "trusted_proxy_auth_missing_role",
        roleName,
      });
      return { status: 503, error: "Proxy role mapping is misconfigured" };
    }
  }

  const currentRoles = await roleRepository.listUserRoles(userRecord.id);
  const currentNames = new Set(currentRoles.map((role) => role.roleName));
  for (const roleName of mappedRoles) {
    if (!currentNames.has(roleName)) {
      await roleRepository.assignRoleNameToUser({
        userId: userRecord.id,
        roleName,
        grantedBy: userRecord.id,
      });
    }
  }
  for (const role of currentRoles) {
    if (
      managedRoles.has(role.roleName) &&
      !mappedRoles.includes(role.roleName)
    ) {
      await takeRoleFromUser(role.roleId, userRecord.id);
    }
  }
  PermissionManager.getInstance().invalidateUserPermissionCache(userRecord.id);

  const deviceInfo = parseUserAgent(req);
  if (!(await authManager.unlockWithSystemKey(userRecord.id))) {
    return { status: 409, error: "User encryption data is unavailable" };
  }
  await syncSharedCredentialsForUserRoles(
    userRecord.id,
    "trusted_proxy_login_role_shared_credentials",
  );
  // The proxy owns second factors, so only the session length applies.
  const policy = await evaluateAuthPolicy({
    userId: userRecord.id,
    methodId: "proxy",
    external: true,
    deviceType: deviceInfo.type,
    trustedDevice: false,
    mfaSatisfied: false,
    secondFactors: [],
  });
  const token = await authManager.generateJWTToken(userRecord.id, {
    deviceType: deviceInfo.type,
    deviceInfo: deviceInfo.deviceInfo,
    maxAgeSeconds: policy.maxSessionSeconds,
    idleTimeoutSeconds: policy.idleTimeoutSeconds,
  });
  const { ipAddress, userAgent } = getRequestMeta(req);
  await logAudit({
    userId: userRecord.id,
    username: userRecord.username,
    action: "trusted_proxy_login",
    resourceType: "session",
    ipAddress,
    userAgent,
    success: true,
  });
  await recordLogin(req, userRecord.id, { methodId: "proxy", success: true });
  emitInternalEvent("user_login", userRecord.id, undefined, {
    username: userRecord.username,
    ipAddress,
    userAgent,
    methodId: "proxy",
    deviceType: deviceInfo.type,
    deviceInfo: deviceInfo.deviceInfo,
    restricted: false,
  });
  authLogger.success("Trusted proxy login successful", {
    operation: "trusted_proxy_login",
    userId: userRecord.id,
    sessionId: readToken<JWTPayload>(token).sessionId,
    mappedRoles,
  });

  return { token, policy, userRecord };
}
