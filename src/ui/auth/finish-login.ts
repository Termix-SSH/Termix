import {
  desktopParentTarget,
  isEmbeddedAuthFrame,
  isInElectronWebView,
  isInMobileWebView,
  type EmbeddedFrameWindow,
} from "@/lib/embedded-frame";
import { handOffToApp, pendingAppReturn } from "@/lib/app-return";
import { getCurrentToken, getUserInfo } from "@/api/auth-api";
import type { LoginResponse, SecondFactorRef } from "@/api/auth-methods-api";
import { clearDesktopManualLogout, storeAuth } from "@/lib/stored-login";
import { LoginPageError } from "./login-errors";

export interface SignedIn {
  username: string;
  userId?: string;
  isAdmin: boolean;
}

export interface FinishHandlers {
  secondFactor: (tempToken: string, factors?: SecondFactorRef[]) => void;
  /** The mobile app or the desktop's link window took the login over. */
  handedOff: () => void;
  signedIn: (user: SignedIn) => void;
}

/** A browser login the mobile app asked for goes back to the app. */
export async function handOffLogin(
  token?: string | null,
  appCode?: string | null,
): Promise<boolean> {
  if (!pendingAppReturn() || isEmbeddedAuthFrame()) return false;
  if (appCode) return handOffToApp({ code: appCode });
  const value = token || (await getCurrentToken());
  return handOffToApp(value ? { token: value } : { error: "no_token" });
}

/** Tells the mobile app's web view that the login worked. */
export function postMobileToken(token: string): void {
  (window as EmbeddedFrameWindow).ReactNativeWebView?.postMessage(
    JSON.stringify({ type: "AUTH_SUCCESS", token }),
  );
}

/**
 * Tells the desktop window that holds this page that the login worked. The
 * frame never sends X-Electron-App, so the token only sits in an HttpOnly
 * cookie on this origin and is read back for the parent.
 */
export function postDesktopToken(
  source: string,
  token: string | null,
): boolean {
  const target = desktopParentTarget();
  if (!target) return false;
  window.parent.postMessage(
    {
      type: "AUTH_SUCCESS",
      source,
      platform: "desktop",
      token,
      timestamp: Date.now(),
    },
    target,
  );
  return true;
}

/** Signs this window in with the session the server just set. */
export async function signInHere(
  fallbackUsername: string,
  handlers: FinishHandlers,
): Promise<void> {
  const me = await getUserInfo();
  const username = me.username || fallbackUsername;
  storeAuth(username);
  clearDesktopManualLogout();
  handlers.signedIn({
    username,
    userId: me.userId || undefined,
    isAdmin: !!me.is_admin,
  });
}

/**
 * Every login ends here: the second factor step, a hand off to the mobile
 * or desktop app, or signing in this window.
 */
export async function finishLogin(
  res: LoginResponse,
  source: string,
  handlers: FinishHandlers,
  fallbackUsername = "",
): Promise<void> {
  if (res?.requires_totp || res?.requires_second_factor) {
    handlers.secondFactor(res.temp_token ?? "", res.second_factors);
    return;
  }
  if (!res?.success) throw new LoginPageError("");
  if (isInMobileWebView()) {
    // Native app requests get the token in the login answer.
    postMobileToken(res?.token ?? "");
    handlers.handedOff();
    return;
  }
  if (isInElectronWebView()) {
    const token = res?.token ?? (await getCurrentToken());
    if (postDesktopToken(source, token ?? null)) {
      handlers.handedOff();
      return;
    }
  }
  if (await handOffLogin(res?.token, res?.app_code)) return;
  await signInHere(res.username || fallbackUsername, handlers);
}
