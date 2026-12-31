import type { ProbeProblem } from "./api";

type Translate = (key: string, options?: Record<string, unknown>) => string;

export function problemText(
  t: Translate,
  problem: ProbeProblem | undefined,
  message: string | undefined,
): string {
  switch (problem) {
    case "invalid_url":
      return t("sync.problems.invalidUrl");
    case "tls_untrusted":
      return t("sync.problems.tlsUntrusted");
    case "basic_auth_required":
      return t("sync.problems.basicAuthRequired");
    case "proxy_login":
      return t("sync.problems.proxyLogin");
    case "client_cert_invalid":
      return t("sync.problems.clientCertInvalid");
    case "not_termix":
      return t("sync.problems.notTermix");
    case "sync_off":
      return t("sync.problems.syncOff");
    case "version_mismatch":
      return t("sync.problems.versionMismatch");
    case "different_account":
      return t("sync.problems.differentAccount");
    default:
      return message
        ? t("sync.problems.unreachableWithReason", { reason: message })
        : t("sync.problems.unreachable");
  }
}

/** The text for a link or sign in call the server turned down. */
export function answerText(t: Translate, error: unknown): string {
  const data = (
    error as {
      response?: {
        data?: { error?: string; problem?: ProbeProblem; message?: string };
      };
    }
  )?.response?.data;
  return data?.error === "different_account"
    ? t("sync.problems.differentAccount")
    : problemText(t, data?.problem, data?.message);
}
