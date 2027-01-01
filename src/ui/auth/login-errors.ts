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
  login_step_expired: "auth.errors.stepExpired",
  second_factor_unavailable: "auth.secondFactorUnavailable",
  external_login_required: "auth.externalLoginRequired",
  account_disabled: "auth.accountDisabled",
  account_pending: "auth.accountPending",
  address_not_allowed: "auth.addressNotAllowed",
  ADDRESS_NOT_ALLOWED: "auth.addressNotAllowed",
  registration_disabled: "messages.registrationDisabled",
  user_not_allowed: "messages.userNotAllowed",
  SERVER_DISK_FULL: "auth.errors.serverDiskFull",
  RESET_CODE_INVALID: "auth.errors.wrongResetCode",
};

/** The text for an error code from the server, or null for one not known. */
function codeText(code: unknown, t: Translate): string | null {
  return typeof code === "string" && Object.hasOwn(CODE_KEYS, code)
    ? t(CODE_KEYS[code])
    : null;
}

/**
 * The text for a redirect login that came back with an error. Anyone can
 * write a link with their own error in it, so an unknown one is never shown.
 */
export function redirectErrorText(error: unknown, t: Translate): string {
  return codeText(error, t) ?? t("errors.externalAuthFailed");
}

/** A 4xx answer from a login method says what is wrong (LDAP down, ...). */
function serverText(err: ErrorShape): string | null {
  const text = err.response?.data?.error;
  if (typeof text === "string" && text) return text;
  return (err.name === "ApiError" && err.message) || null;
}

function tooManyText(remainingTime: unknown, t: Translate): string {
  const seconds = Number(remainingTime);
  if (!Number.isFinite(seconds) || seconds <= 0)
    return t("auth.errors.tooMany");
  return t("auth.errors.tooManyWait", {
    count: Math.max(1, Math.ceil(seconds / 60)),
  });
}

function isOffline(err: ErrorShape): boolean {
  return (
    ["ERR_NETWORK", "NETWORK_ERROR", "ECONNABORTED"].includes(err.code ?? "") ||
    /network|timeout|fetch/i.test(err.message ?? "")
  );
}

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
  const known =
    codeText(data?.code ?? err.code, t) ?? refusedPasswordText(error, t);
  if (known) return known;
  if (status === 429) return tooManyText(data?.remainingTime, t);
  if (status === 401) return t(wrongKey);
  if (!err.response && !status)
    return t(isOffline(err) ? "auth.errors.noServer" : fallbackKey);
  if (status && status >= 500) return t(fallbackKey);
  return serverText(err) ?? t(fallbackKey);
}
