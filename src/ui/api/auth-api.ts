import {
  authApi,
  forgetClientAuth,
  handleApiError,
  markUserAuthenticated,
} from "./client";
import { isElectron } from "@/lib/electron";
import type { LoginResponse } from "./auth-methods-api";
import type { AuthResponse, UserInfo } from "./types";

export async function registerUser(
  username: string,
  password: string,
): Promise<Record<string, unknown>> {
  try {
    const response = await authApi.post("/users/create", {
      username,
      password,
    });
    return response.data;
  } catch (error) {
    handleApiError(error, "register user");
  }
}

export async function adminCreateUser(
  username: string,
  password: string,
): Promise<Record<string, unknown>> {
  try {
    const response = await authApi.post("/users/admin-create", {
      username,
      password,
    });
    return response.data;
  } catch (error) {
    handleApiError(error, "admin create user");
  }
}

export async function loginUser(
  username: string,
  password: string,
  rememberMe: boolean = false,
): Promise<LoginResponse> {
  try {
    const response = await authApi.post("/users/login", {
      username,
      password,
      rememberMe,
    });

    if (response.data.token) {
      localStorage.setItem("jwt", response.data.token);
    }

    if (response.data.success && !response.data.requires_totp) {
      markUserAuthenticated();
    }

    return response.data;
  } catch (error) {
    throw handleApiError(error, "login user");
  }
}

export async function requestTrustedProxyLogin(): Promise<{
  enabled: boolean;
  success?: boolean;
  username?: string;
  userId?: string;
  is_admin?: boolean;
  token?: string;
  app_code?: string;
}> {
  const response = await authApi.post("/users/proxy-login");
  if (response.data.token) localStorage.setItem("jwt", response.data.token);
  if (response.data.success) markUserAuthenticated();
  return response.data;
}

export async function logoutUser(): Promise<{
  success: boolean;
  message: string;
  /** Where the login method wants the browser to go next, if anywhere. */
  redirectUrl?: string;
}> {
  try {
    const response = await authApi.post("/users/logout");
    forgetClientAuth();
    return response.data;
  } catch (error) {
    forgetClientAuth();
    handleApiError(error, "logout user");
  }
}

let userInfoInflight: Promise<UserInfo> | null = null;

/** Callers asking at the same time share one request. */
export function getUserInfo(): Promise<UserInfo> {
  userInfoInflight ??= (async () => {
    try {
      const response = await authApi.get("/users/me");
      markUserAuthenticated();
      return response.data as UserInfo;
    } catch (error) {
      handleApiError(error, "fetch user info");
    } finally {
      userInfoInflight = null;
    }
  })();
  return userInfoInflight;
}

export async function getCurrentToken(): Promise<string | null> {
  try {
    const response = await authApi.get("/users/me/token");
    return response.data?.token ?? null;
  } catch {
    return null;
  }
}

/** In the desktop app WebSockets sign in with the token, not the cookie. */
export async function keepDesktopToken(): Promise<void> {
  if (!isElectron()) return;
  const token = await getCurrentToken();
  if (token) localStorage.setItem("jwt", token);
}

export async function getRegistrationAllowed(): Promise<{ allowed: boolean }> {
  try {
    const response = await authApi.get("/users/registration-allowed");
    return response.data;
  } catch (error) {
    handleApiError(error, "check registration status");
  }
}

export async function getPasswordLoginAllowed(): Promise<{
  allowed: boolean;
  /** Turned off by an admin but kept on because nothing else can sign in. */
  forced?: boolean;
}> {
  try {
    const response = await authApi.get("/users/password-login-allowed");
    return response.data;
  } catch (error) {
    handleApiError(error, "check password login status");
  }
}

export async function getSetupRequired(): Promise<{ setup_required: boolean }> {
  try {
    const response = await authApi.get("/users/setup-required");
    return response.data;
  } catch (error) {
    handleApiError(error, "check setup status");
  }
}

// Module-level (not per-component) so concurrent/duplicate mounts -- e.g.
// React StrictMode's intentional double-invoke of effects in dev, or any
// other double-call -- share one in-flight request instead of each minting
// its own session. Minting more than one session here is not just wasted
// work: the backend sets a fresh `jwt` cookie on every call, and since the
// auth middleware prefers the cookie over the Authorization header, a
// second mint silently invalidates whichever token the app already started
// using, surfacing as a spurious "session expired/revoked" on the very
// next request.
let desktopAutoSessionRequest: Promise<DesktopAutoSessionOutcome> | null = null;

// A 403 from the auto-session endpoint means the backend positively
// evaluated the request and declined (not loopback, or not exactly one
// local user) -- that verdict won't change by retrying. Any other failure
// (connection refused, timeout, 5xx) most likely means the embedded
// backend process hasn't finished booting yet, which is routine on a cold
// first launch, so it's worth retrying rather than treated as final.
type DesktopAutoSessionOutcome =
  | { kind: "success"; data: AuthResponse }
  | { kind: "declined" }
  | { kind: "retry" };

/**
 * Electron-only, non-iframed local login: exchanges the embedded backend's
 * auto-provisioned local user for a session without ever showing a login
 * form. If the local database contains multiple users, the backend
 * deterministically chooses the admin account, or the earliest registered
 * account if no admin exists.
 */
export async function requestDesktopAutoSession(): Promise<DesktopAutoSessionOutcome> {
  if (desktopAutoSessionRequest) return desktopAutoSessionRequest;

  desktopAutoSessionRequest = (async () => {
    try {
      const response = await authApi.post("/users/internal/auto-session");
      if (response.data?.token) {
        localStorage.setItem("jwt", response.data.token);
      }
      if (response.data?.success) {
        markUserAuthenticated();
        return { kind: "success" as const, data: response.data };
      }
      return { kind: "declined" as const };
    } catch (err) {
      const status =
        (err as { status?: number; response?: { status?: number } })?.status ??
        (err as { response?: { status?: number } })?.response?.status;
      if (status === 403) {
        return { kind: "declined" as const };
      }
      return { kind: "retry" as const };
    }
  })();

  try {
    return await desktopAutoSessionRequest;
  } finally {
    desktopAutoSessionRequest = null;
  }
}

export async function initiatePasswordReset(
  username: string,
): Promise<Record<string, unknown>> {
  try {
    const response = await authApi.post("/users/initiate-reset", { username });
    return response.data;
  } catch (error) {
    handleApiError(error, "initiate password reset");
  }
}

export async function verifyPasswordResetCode(
  username: string,
  resetCode: string,
): Promise<Record<string, unknown>> {
  try {
    const response = await authApi.post("/users/verify-reset-code", {
      username,
      resetCode,
    });
    return response.data;
  } catch (error) {
    handleApiError(error, "verify reset code");
  }
}

export async function completePasswordReset(
  username: string,
  tempToken: string,
  newPassword: string,
  confirmDataWipe = false,
): Promise<Record<string, unknown>> {
  try {
    const response = await authApi.post("/users/complete-reset", {
      username,
      tempToken,
      newPassword,
      confirmDataWipe,
    });
    return response.data;
  } catch (error) {
    handleApiError(error, "complete password reset");
  }
}

export interface PasswordRules {
  minLength: number;
  checkBreached: boolean;
}

export async function getPasswordRules(): Promise<PasswordRules> {
  try {
    const response = await authApi.get("/users/password-rules");
    return response.data;
  } catch (error) {
    handleApiError(error, "get the password rules");
  }
}

export async function getSignInMessage(): Promise<string> {
  try {
    const response = await authApi.get("/users/sign-in-message");
    const message: unknown = response.data?.message;
    return typeof message === "string" ? message : "";
  } catch (error) {
    handleApiError(error, "get the sign in message");
  }
}

export async function changePassword(oldPassword: string, newPassword: string) {
  try {
    const response = await authApi.post("/users/change-password", {
      oldPassword,
      newPassword,
    });
    return response.data;
  } catch (error) {
    handleApiError(error, "change password");
  }
}

export async function getPasswordResetAllowed(): Promise<boolean> {
  try {
    const response = await authApi.get("/users/password-reset-allowed");
    return response.data.allowed;
  } catch (error) {
    handleApiError(error, "get password reset allowed");
  }
}
