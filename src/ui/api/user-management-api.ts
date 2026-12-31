import { authApi, handleApiError } from "@/api/client";
import type { UserInfo } from "@/api/types";
import { getConnectedRemoteApi } from "@/api/remote-server-api";
export { getPasswordResetAllowed } from "./auth-api";
import type { PasswordRules } from "./auth-api";

export type UserListOptions = {
  /** Case-insensitive username substring filter. */
  search?: string;
  /** Page size. Omit to fetch every user (what the share pickers want). */
  limit?: number;
  offset?: number;
  /** Only accounts in this state. Needs admin.users.view. */
  status?: "active" | "disabled" | "pending";
};

export async function getUserList(
  options: UserListOptions = {},
): Promise<{ users: UserInfo[]; total?: number }> {
  try {
    const api = (await getConnectedRemoteApi()) ?? authApi;
    const response = await api.get("/users/list", {
      params: {
        ...(options.search ? { search: options.search } : {}),
        ...(options.limit ? { limit: options.limit } : {}),
        ...(options.offset ? { offset: options.offset } : {}),
        ...(options.status ? { status: options.status } : {}),
      },
    });
    return response.data;
  } catch (error) {
    handleApiError(error, "fetch user list");
  }
}

/** Everyone's sessions, or one account's. */
export async function getSessions(userId?: string): Promise<{
  sessions: {
    id: string;
    userId: string;
    username?: string;
    deviceType: string;
    deviceInfo: string;
    createdAt: string;
    expiresAt: string;
    lastActiveAt: string;
    isRevoked?: boolean;
    isCurrentSession?: boolean;
  }[];
}> {
  try {
    const response = await authApi.get("/users/sessions", {
      params: userId ? { userId } : {},
    });
    return response.data;
  } catch (error) {
    handleApiError(error, "fetch sessions");
  }
}

export interface LoginHistoryEntry {
  id: number;
  createdAt: string;
  success: boolean;
  method: string;
  ipAddress: string;
  device: string;
  reason: string | null;
}

/** Sign ins and failed tries, newest first. Your own without a user id. */
export async function getLoginHistory(
  userId?: string,
): Promise<LoginHistoryEntry[]> {
  try {
    const response = await authApi.get(
      userId
        ? `/users/admin/${encodeURIComponent(userId)}/login-history`
        : "/users/me/login-history",
    );
    return response.data?.entries ?? [];
  } catch (error) {
    handleApiError(error, "list sign ins");
  }
}

export async function revokeSession(
  sessionId: string,
): Promise<{ success: boolean; message: string }> {
  try {
    const response = await authApi.delete(`/users/sessions/${sessionId}`);
    return response.data;
  } catch (error) {
    handleApiError(error, "revoke session");
  }
}

export async function revokeAllUserSessions(
  userId: string,
): Promise<{ success: boolean; message: string }> {
  try {
    const response = await authApi.post("/users/sessions/revoke-all", {
      targetUserId: userId,
      exceptCurrent: false,
    });
    return response.data;
  } catch (error) {
    handleApiError(error, "revoke all user sessions");
  }
}

export interface ApiKey {
  id: string;
  name: string;
  userId: string;
  username: string | null;
  tokenPrefix: string;
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  isActive: boolean;
  /** Null for full access. */
  scopes?: string[] | null;
  /** Hosts the key is held to. Null for every host its user can reach. */
  hostIds?: number[] | string | null;
  /** Runs what approval rules would hold for a person. */
  autoApprove?: boolean;
  /** Addresses and ranges the key works from. Null for anywhere. */
  allowedAddresses?: string[] | string | null;
}

/** The addresses a key is held to. The server lists them as JSON text. */
export function apiKeyAddresses(key: ApiKey): string[] {
  const value = key.allowedAddresses;
  if (typeof value !== "string") return value ?? [];
  try {
    return JSON.parse(value) as string[];
  } catch {
    return [];
  }
}

export interface ApiKeyGrant {
  /** Addresses and ranges the key works from. */
  allowedAddresses?: string[];
  // The rest is only for keys limited to actions.
  hostIds?: number[];
  autoApprove?: boolean;
}

export interface CreatedApiKey extends ApiKey {
  token: string;
}

/**
 * Leave expiresAt out for the server's 90 days, or pass null for never.
 * Leave scopes out for read only, or pass ["full"] for no limits.
 */
export async function createApiKey(
  name: string,
  userId: string,
  expiresAt?: string | null,
  scopes?: string[] | null,
  grant?: ApiKeyGrant,
): Promise<CreatedApiKey> {
  try {
    const response = await authApi.post("/users/api-keys", {
      name,
      userId,
      ...(expiresAt !== undefined ? { expiresAt } : {}),
      ...(scopes?.length ? { scopes } : {}),
      ...grant,
    });
    return response.data;
  } catch (error) {
    handleApiError(error, "create API key");
  }
}

/** Every key on the server, or one account's. */
export async function getApiKeys(
  userId?: string,
): Promise<{ apiKeys: ApiKey[] }> {
  try {
    const response = await authApi.get("/users/api-keys", {
      params: userId ? { userId } : {},
    });
    return response.data;
  } catch (error) {
    handleApiError(error, "fetch API keys");
  }
}

export async function deleteApiKey(
  keyId: string,
): Promise<{ success: boolean }> {
  try {
    const response = await authApi.delete(`/users/api-keys/${keyId}`);
    return response.data;
  } catch (error) {
    handleApiError(error, "delete API key");
  }
}

/** The signed in user's own keys, for anyone. */
export async function getMyApiKeys(): Promise<{ apiKeys: ApiKey[] }> {
  try {
    const response = await authApi.get("/users/api-keys/mine");
    return response.data;
  } catch (error) {
    handleApiError(error, "fetch API keys");
  }
}

export async function deleteMyApiKey(keyId: string): Promise<void> {
  try {
    await authApi.delete(`/users/api-keys/mine/${encodeURIComponent(keyId)}`);
  } catch (error) {
    handleApiError(error, "delete API key");
  }
}

/** What a held admin change answers instead of applying (HTTP 202). */
export interface AdminHoldTicket {
  held: true;
  holdId: string;
  runsAt: string;
  minutes: number;
  message?: string;
}

export function isAdminHoldTicket(value: unknown): value is AdminHoldTicket {
  return (
    !!value &&
    typeof value === "object" &&
    (value as { held?: unknown }).held === true &&
    typeof (value as { holdId?: unknown }).holdId === "string"
  );
}

export interface AdminHoldSettings {
  /** 0 means off. */
  minutes: number;
  forcedByEnv: boolean;
  adminCount: number;
  active: boolean;
  envName: string;
}

export interface AdminHold {
  id: string;
  kind: string;
  summary: string;
  requestedBy: string | null;
  requestedByName: string;
  requestedAt: string;
  runsAt: string;
  status: "pending" | "applying" | "applied" | "cancelled" | "failed";
  decidedBy: string | null;
  decidedAt: string | null;
  error: string | null;
}

export async function getAdminHoldSettings(): Promise<AdminHoldSettings> {
  try {
    return (await authApi.get("/users/admin-holds/settings")).data;
  } catch (error) {
    throw handleApiError(error, "read the admin wait");
  }
}

/** Turning it off or shortening it can wait too, and then answers a ticket. */
export async function setAdminHoldMinutes(minutes: number): Promise<unknown> {
  try {
    return (await authApi.put("/users/admin-holds/settings", { minutes })).data;
  } catch (error) {
    throw handleApiError(error, "save the admin wait");
  }
}

export async function getAdminHolds(): Promise<AdminHold[]> {
  try {
    return (await authApi.get("/users/admin-holds")).data?.holds ?? [];
  } catch (error) {
    throw handleApiError(error, "list waiting admin changes");
  }
}

async function decideAdminHold(id: string, answer: "approve" | "cancel") {
  try {
    await authApi.post(
      `/users/admin-holds/${encodeURIComponent(id)}/${answer}`,
    );
  } catch (error) {
    throw handleApiError(error, `${answer} an admin change`);
  }
}

export const approveAdminHold = (id: string) => decideAdminHold(id, "approve");
export const cancelAdminHold = (id: string) => decideAdminHold(id, "cancel");

export async function makeUserAdmin(
  userId: string,
): Promise<Record<string, unknown>> {
  try {
    const response = await authApi.post("/users/make-admin", { userId });
    return response.data;
  } catch (error) {
    handleApiError(error, "make user admin");
  }
}

export async function removeAdminStatus(
  userId: string,
): Promise<Record<string, unknown>> {
  try {
    const response = await authApi.post("/users/remove-admin", { userId });
    return response.data;
  } catch (error) {
    handleApiError(error, "remove admin status");
  }
}

export async function deleteUser(
  username: string,
  successorUserId?: string | "none",
): Promise<Record<string, unknown>> {
  try {
    const response = await authApi.delete("/users/delete-user", {
      data: { username, successorUserId },
    });
    return response.data;
  } catch (error) {
    handleApiError(error, "delete user");
  }
}

export async function deleteAccount(
  password: string,
): Promise<Record<string, unknown>> {
  try {
    const response = await authApi.delete("/users/delete-account", {
      data: { password },
    });
    return response.data;
  } catch (error) {
    handleApiError(error, "delete account");
  }
}

// Raw axios errors propagate here so callers can detect the 409
// DATA_WIPE_REQUIRED code and re-submit with confirmDataWipe.
export async function adminResetUserPassword(
  userId: string,
  newPassword: string,
  confirmDataWipe = false,
): Promise<{ message: string; dataWiped?: boolean }> {
  const response = await authApi.post("/users/admin/reset-password", {
    userId,
    newPassword,
    confirmDataWipe,
  });
  return response.data;
}

export async function adminExportUserData(
  userId: string,
): Promise<Record<string, unknown>> {
  try {
    const response = await authApi.get(
      `/users/admin/export/${encodeURIComponent(userId)}`,
      { timeout: 120000 },
    );
    return response.data;
  } catch (error) {
    handleApiError(error, "export user data");
  }
}

export async function updateRegistrationAllowed(
  allowed: boolean,
): Promise<Record<string, unknown>> {
  try {
    const response = await authApi.patch("/users/registration-allowed", {
      allowed,
    });
    return response.data;
  } catch (error) {
    handleApiError(error, "update registration allowed");
  }
}

export async function getExternalAutoProvision(): Promise<{
  enabled: boolean;
}> {
  try {
    const response = await authApi.get("/users/external-auto-provision");
    return response.data;
  } catch (error) {
    handleApiError(error, "check OIDC auto-provision status");
  }
}

export async function updateExternalAutoProvision(
  enabled: boolean,
): Promise<Record<string, unknown>> {
  try {
    const response = await authApi.patch("/users/external-auto-provision", {
      enabled,
    });
    return response.data;
  } catch (error) {
    handleApiError(error, "update OIDC auto-provision");
  }
}

export async function getCredentialStorage(): Promise<{ enabled: boolean }> {
  try {
    const response = await authApi.get("/users/credential-storage");
    return response.data;
  } catch (error) {
    handleApiError(error, "check credential storage setting");
  }
}

export async function updateCredentialStorage(
  enabled: boolean,
): Promise<{ enabled: boolean }> {
  try {
    const response = await authApi.patch("/users/credential-storage", {
      enabled,
    });
    return response.data;
  } catch (error) {
    handleApiError(error, "update credential storage setting");
  }
}

export async function getHostKeyPolicy(): Promise<{
  trustOnFirstUse: boolean;
}> {
  try {
    const response = await authApi.get("/users/host-key-policy");
    return response.data;
  } catch (error) {
    handleApiError(error, "check host key trust setting");
  }
}

export async function updateHostKeyPolicy(
  trustOnFirstUse: boolean,
): Promise<{ trustOnFirstUse: boolean }> {
  try {
    const response = await authApi.patch("/users/host-key-policy", {
      trustOnFirstUse,
    });
    return response.data;
  } catch (error) {
    handleApiError(error, "update host key trust setting");
  }
}

export async function getSecondFactorAfterExternalLogin(): Promise<{
  enabled: boolean;
}> {
  try {
    const response = await authApi.get(
      "/users/second-factor-after-external-login",
    );
    return response.data;
  } catch (error) {
    handleApiError(error, "check second factor after external login status");
  }
}

export async function updateSecondFactorAfterExternalLogin(
  enabled: boolean,
): Promise<Record<string, unknown>> {
  try {
    const response = await authApi.patch(
      "/users/second-factor-after-external-login",
      { enabled },
    );
    return response.data;
  } catch (error) {
    handleApiError(error, "update second factor after external login");
  }
}

export async function updatePasswordLoginAllowed(
  allowed: boolean,
): Promise<{ allowed: boolean }> {
  try {
    const response = await authApi.patch("/users/password-login-allowed", {
      allowed,
    });
    return response.data;
  } catch (error) {
    handleApiError(error, "update password login allowed");
  }
}

export async function updatePasswordRules(
  rules: Partial<PasswordRules>,
): Promise<PasswordRules> {
  try {
    const response = await authApi.patch("/users/password-rules", rules);
    return response.data;
  } catch (error) {
    handleApiError(error, "update the password rules");
  }
}

export async function updateSignInMessage(message: string): Promise<string> {
  try {
    const response = await authApi.patch("/users/sign-in-message", { message });
    return response.data.message;
  } catch (error) {
    handleApiError(error, "update the sign in message");
  }
}

export async function updatePasswordResetAllowed(
  allowed: boolean,
): Promise<{ allowed: boolean }> {
  try {
    const response = await authApi.patch("/users/password-reset-allowed", {
      allowed,
    });
    return response.data;
  } catch (error) {
    handleApiError(error, "update password reset allowed");
  }
}
