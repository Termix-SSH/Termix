import { isElectron } from "@/lib/electron";
import { startLoginRedirect } from "@/api/auth-methods-api";
import { pendingAppReturn } from "@/lib/app-return";
import {
  desktopParentTarget,
  isEmbeddedAuthFrame,
  isInElectronWebView,
} from "@/lib/embedded-frame";
import type { FinishHandlers } from "./finish-login";
import { parseSecondFactorIds } from "./url-login";
import { LoginPageError } from "./login-errors";
import { desktopBridge } from "@/lib/desktop-bridge";

/** Works on a plain http page too, where randomUUID is missing. */
const randomState = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(24)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

/**
 * Sends the browser to a redirect login (SSO). Inside the desktop app the
 * system browser does it, so captchas work and the answer comes back to a
 * local port. Throws a LoginPageError with the text to show.
 */
export async function startRedirectLogin(
  methodId: string,
  instanceId: string | undefined,
  rememberMe: boolean,
  handlers: Pick<FinishHandlers, "secondFactor">,
  texts: { badUrl: string; failed: (error: unknown) => string },
): Promise<void> {
  const callbackPort = 17832 + Math.floor(Math.random() * 100);
  const callbackState = randomState();
  const desktopTarget = isInElectronWebView() ? desktopParentTarget() : null;
  if (desktopTarget) {
    const authUrl = await startLoginRedirect(methodId, {
      instanceId,
      rememberMe,
      desktopCallbackPort: callbackPort,
      desktopCallbackState: callbackState,
    });
    if (!authUrl) throw new LoginPageError(texts.badUrl);
    window.parent.postMessage(
      {
        type: "OIDC_SYSTEM_BROWSER_AUTH",
        source: "oidc_request",
        authUrl,
        callbackPort,
        callbackState,
        providerId: -1,
      },
      desktopTarget,
    );
    return;
  }
  const bridge = desktopBridge();
  if (isElectron() && bridge?.externalBrowserLogin) {
    const authUrl = await startLoginRedirect(methodId, {
      instanceId,
      rememberMe,
      desktopCallbackPort: callbackPort,
      desktopCallbackState: callbackState,
    });
    if (!authUrl) throw new LoginPageError(texts.badUrl);
    const result = await bridge.externalBrowserLogin(
      authUrl,
      callbackPort,
      callbackState,
    );
    if (result.success && result.token) {
      localStorage.setItem("jwt", result.token);
      window.location.reload();
      return;
    }
    if (result.secondFactor) {
      handlers.secondFactor(
        result.tempToken ?? "",
        parseSecondFactorIds(result.factors ?? null),
      );
      return;
    }
    throw new LoginPageError(texts.failed(result.error));
  }
  const appReturn = isEmbeddedAuthFrame() ? null : pendingAppReturn();
  const authUrl = await startLoginRedirect(methodId, {
    instanceId,
    rememberMe,
    ...(appReturn ? { appCallbackUrl: appReturn } : {}),
  });
  if (!authUrl || authUrl === "undefined")
    throw new LoginPageError(texts.badUrl);
  window.location.replace(authUrl);
}
