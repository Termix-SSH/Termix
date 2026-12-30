import { useEffect, useRef, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { requestTrustedProxyLogin } from "@/api/auth-api";
import { isElectron } from "@/lib/electron";
import { isInElectronWebView } from "@/lib/embedded-frame";
import { storeAuth } from "@/lib/stored-login";
import {
  handOffLogin,
  type FinishHandlers,
  type SignedIn,
} from "./finish-login";
import { redirectErrorText } from "./login-errors";
import {
  finishUrlLogin,
  parseSecondFactorIds,
  readUrlLogin,
} from "./url-login";

/** A proxy in front (Authelia, Cloudflare Access) may vouch for the person. */
export function useProxyLogin(signedIn: (user: SignedIn) => void): void {
  const tried = useRef(false);
  useEffect(() => {
    if (tried.current || isElectron()) return;
    tried.current = true;
    requestTrustedProxyLogin()
      .then(async (result) => {
        if (!result.enabled || !result.success) return;
        if (await handOffLogin(result.token, result.app_code)) return;
        storeAuth(result.username || "");
        signedIn({
          username: result.username || "",
          userId: result.userId || undefined,
          isAdmin: !!result.is_admin,
        });
      })
      .catch(() => {
        // The server logs why; the page stays as it is.
      });
  }, [signedIn]);
}

/**
 * Goes on after a login that ran in another place: what a redirect login
 * left in the address, or what the desktop window heard back from the
 * system browser.
 */
export function useReturnedLogin(
  handlers: FinishHandlers,
  latest: RefObject<FinishHandlers>,
  setError: (text: string) => void,
  setBusy: (busy: boolean) => void,
): void {
  const { t } = useTranslation();
  const urlRead = useRef(false);
  useEffect(() => {
    if (urlRead.current) return;
    urlRead.current = true;
    const result = readUrlLogin();
    if (result.kind === "second-factor") {
      handlers.secondFactor(result.tempToken, result.factors);
    } else if (result.kind === "error") {
      setError(redirectErrorText(result.code, t));
    } else if (result.kind === "success") {
      finishUrlLogin(result.token, handlers).catch(() =>
        setError(t("errors.failedUserInfo")),
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reads the address once
  }, []);

  useEffect(() => {
    if (!isInElectronWebView()) return;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || typeof data !== "object") return;
      if (data.type !== "OIDC_SYSTEM_BROWSER_AUTH_RESULT" || data.success)
        return;
      setBusy(false);
      if (!data.secondFactor) {
        setError(redirectErrorText(data.error, t));
        return;
      }
      latest.current.secondFactor(
        typeof data.tempToken === "string" ? data.tempToken : "",
        parseSecondFactorIds(
          typeof data.factors === "string" ? data.factors : null,
        ),
      );
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [t, latest, setBusy, setError]);
}
