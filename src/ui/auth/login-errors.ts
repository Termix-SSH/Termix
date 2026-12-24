import { refusedPasswordText } from "./password-rules";

/** An error this page raised itself, with a text ready to show (or none). */
export class LoginPageError extends Error {}

type Translate = (key: string, options?: Record<string, unknown>) => string;

interface ErrorShape {
  name?: string;
  message?: string;
  code?: string;
  status?: number;
  response?: {
    status?: number;
    data?: { error?: unknown; code?: unknown; remainingTime?: unknown };
  };
}

const CODE_KEYS: Record<string, string> = {
  SESSION_EXPIRED: "auth.errors.stepExpired",
  second_factor_unavailable: "auth.secondFactorUnavailable",
  external_login_required: "auth.externalLoginRequired",
  account_disabled: "auth.accountDisabled",
  account_pending: "auth.accountPending",
  address_not_allowed: "auth.addressNotAllowed",
  ADDRESS_NOT_ALLOWED: "auth.addressNotAllowed",
};

/**
 * The line shown under a login form for a failed request. A wrong name and
 * a wrong password read the same, server errors never show their text, and
 * too many tries says how long to wait.
 */
export function loginErrorText(
  error: unknown,
  t: Translate,
  fallbackKey = "errors.loginFailed",
  wrongKey = "auth.errors.wrongLogin",
): string {
  if (error instanceof LoginPageError) return error.message || t(fallbackKey);
  const err = (error ?? {}) as ErrorShape;
  const data = err.response?.data;
  const status = err.response?.status ?? err.status;
  const rawCode = data?.code ?? err.code;
  const code = typeof rawCode === "string" ? rawCode : "";
  if (CODE_KEYS[code]) return t(CODE_KEYS[code]);
  const refused = refusedPasswordText(error, t);
  if (refused) return refused;
  if (status === 429) {
    const seconds = Number(data?.remainingTime);
    if (Number.isFinite(seconds) && seconds > 0) {
      return t("auth.errors.tooManyWait", {
        count: Math.max(1, Math.ceil(seconds / 60)),
      });
    }
    return t("auth.errors.tooMany");
  }
  if (status === 401) return t(wrongKey);
  if (!err.response && !status) {
    const offline =
      err.code === "ERR_NETWORK" ||
      err.code === "NETWORK_ERROR" ||
      err.code === "ECONNABORTED" ||
      /network|timeout|fetch/i.test(err.message ?? "");
    return t(offline ? "auth.errors.noServer" : fallbackKey);
  }
  if (status && status >= 500) return t(fallbackKey);
  // A login plugin's 4xx answer says what is wrong (LDAP down, ...).
  if (typeof data?.error === "string" && data.error) return data.error;
  if (err.name === "ApiError" && err.message) return err.message;
  return t(fallbackKey);
}
