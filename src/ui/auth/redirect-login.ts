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

interface ExternalLoginResult {
  success: boolean;
  token?: string;
  error?: string;
  secondFactor?: boolean;
  tempToken?: string;
  factors?: string;
}

type DesktopBridge = {
  electronAPI?: {
    externalBrowserLogin?: (
      authUrl: string,
      port: number,
    ) => Promise<ExternalLoginResult>;
  };
};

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
  texts: { badUrl: string; failed: string },
): Promise<void> {
  const callbackPort = 17832 + Math.floor(Math.random() * 100);
  const desktopTarget = isInElectronWebView() ? desktopParentTarget() : null;
  if (desktopTarget) {
    const authUrl = await startLoginRedirect(methodId, {
      instanceId,
      rememberMe,
      desktopCallbackPort: callbackPort,
    });
    if (!authUrl) throw new LoginPageError(texts.badUrl);
    window.parent.postMessage(
      {
        type: "OIDC_SYSTEM_BROWSER_AUTH",
        source: "oidc_request",
        authUrl,
        callbackPort,
        providerId: -1,
      },
      desktopTarget,
    );
    return;
  }
  const bridge = (window as unknown as DesktopBridge).electronAPI;
  if (isElectron() && bridge?.externalBrowserLogin) {
    const authUrl = await startLoginRedirect(methodId, {
      instanceId,
      rememberMe,
      desktopCallbackPort: callbackPort,
    });
    if (!authUrl) throw new LoginPageError(texts.badUrl);
    const result = await bridge.externalBrowserLogin(authUrl, callbackPort);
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
    throw new LoginPageError(result.error || texts.failed);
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
