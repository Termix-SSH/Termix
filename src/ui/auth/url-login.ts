import type { SecondFactorRef } from "@/api/auth-methods-api";
import { getCurrentToken } from "@/api/auth-api";
import { isInElectronWebView, isInMobileWebView } from "@/lib/embedded-frame";
import {
  handOffLogin,
  postDesktopToken,
  postMobileToken,
  signInHere,
  type FinishHandlers,
} from "./finish-login";

/** An empty list means "whichever factors this page can draw". */
export function parseSecondFactorIds(value: string | null): SecondFactorRef[] {
  const ids = (value ?? "").split(",").filter(Boolean);
  return ids.map((id) => ({ id, pluginId: "", labelKey: "" }));
}

/** Error codes a redirect login can come back with, and their texts. */
const ERROR_KEYS: Record<string, string> = {
  registration_disabled: "messages.registrationDisabled",
  user_not_allowed: "messages.userNotAllowed",
  account_disabled: "auth.accountDisabled",
  account_pending: "auth.accountPending",
  address_not_allowed: "auth.addressNotAllowed",
  second_factor_unavailable: "auth.secondFactorUnavailable",
};

export type UrlLogin =
  | { kind: "none" }
  | { kind: "second-factor"; tempToken: string; factors: SecondFactorRef[] }
  | { kind: "error"; key: string | null; code: string }
  | { kind: "success"; token: string | null };

function cleanUrl(): void {
  window.history.replaceState({}, document.title, window.location.pathname);
}

/** Reads what a redirect login (SSO, an invite) left in the address. */
export function readUrlLogin(search = window.location.search): UrlLogin {
  const params = new URLSearchParams(search);
  if (params.get("second_factor") === "1") {
    cleanUrl();
    return {
      kind: "second-factor",
      tempToken: params.get("temp_token") ?? "",
      factors: parseSecondFactorIds(params.get("second_factors")),
    };
  }
  const error = params.get("error");
  if (error) {
    cleanUrl();
    return { kind: "error", key: ERROR_KEYS[error] ?? null, code: error };
  }
  if (params.get("success")) {
    return { kind: "success", token: params.get("token") };
  }
  return { kind: "none" };
}

/**
 * Finishes a redirect login that came back with success. The session is
 * an HttpOnly cookie on this origin, so a token for the mobile or desktop
 * app is read back from the server when the address has none.
 */
export async function finishUrlLogin(
  token: string | null,
  handlers: FinishHandlers,
): Promise<void> {
  if (isInMobileWebView()) {
    const value = token ?? (await getCurrentToken().catch(() => null));
    postMobileToken(value ?? "");
    cleanUrl();
    handlers.handedOff();
    return;
  }
  if (isInElectronWebView()) {
    const value = token ?? (await getCurrentToken().catch(() => null));
    if (postDesktopToken("oidc_callback", value ?? null)) {
      cleanUrl();
      handlers.handedOff();
    }
    return;
  }
  if (await handOffLogin(token)) return;
  await signInHere("", handlers);
  cleanUrl();
}
