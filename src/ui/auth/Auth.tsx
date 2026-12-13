/* eslint-disable react-refresh/only-export-components */
import { ReportLink } from "@/diagnostics/ReportLink";
import {
  desktopParentTarget,
  isEmbeddedAuthFrame,
  isInElectronWebView,
  isInMobileWebView,
  type EmbeddedFrameWindow,
} from "@/lib/embedded-frame";
import { handOffToApp, pendingAppReturn } from "@/lib/app-return";
import { useState, useEffect, useCallback, useRef } from "react";
import { Button } from "@/components/button";
import { Input } from "@/components/input";
import { Separator } from "@/components/separator";
import { toast } from "sonner";
import {
  Eye,
  EyeOff,
  User,
  KeyRound,
  ArrowLeft,
  Shield,
  CheckCircle2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  loginUser,
  registerUser,
  getUserInfo,
  getRegistrationAllowed,
  getPasswordLoginAllowed,
  getPasswordResetAllowed,
  getSetupRequired,
  initiatePasswordReset,
  verifyPasswordResetCode,
  completePasswordReset,
  isElectron,
  getCurrentToken,
  requestDesktopAutoSession,
  requestTrustedProxyLogin,
  acceptUserInvite,
  checkUserInvite,
} from "@/main-axios";
import {
  canOpenLogFolder,
  getEmbeddedServerFailure,
  openLogFolder,
  type EmbeddedServerFailure,
} from "@/lib/embedded-server-status";
import {
  challengeSecondFactor,
  getLoginMethods,
  getPublicSecondFactors,
  getRememberDeviceAllowed,
  startLoginRedirect,
  submitLoginMethod,
  verifySecondFactor,
  type LoginResponse,
  type PublicLoginMethod,
  type SecondFactorRef,
} from "@/api/auth-methods-api";
import { RestoringSignIn } from "./RestoringSignIn";
import { useLoginMethods, useSecondFactors } from "@/plugin-host/auth-registry";
import {
  canDrawSecondFactor,
  PluginLoginMethodView,
  PluginSecondFactorView,
} from "./PluginLoginParts";
import { pluginKey } from "@/lib/plugin-i18n";
import { startPreLoginPlugins } from "@/plugin-host/loader";
import { Checkbox } from "@/components/checkbox";
import { LoadingState } from "@/components/loading-state";
import { useBranding } from "@/contexts/BrandingContext";
import { BrandPanel, CompactBrand } from "./auth-bits";
import {
  changeAppLanguage,
  normalizeLanguageCode,
  rememberLoginLanguage,
} from "@/i18n/i18n";
import { LANGUAGES } from "@/i18n/languages";
import {
  removeSilentSigninFromSearch,
  shouldTriggerSilentSignin,
} from "./silent-signin";
import { Select2 } from "@/components/select2";
import { cn } from "@/lib/utils";

function LanguageRow({
  label,
  value,
  onChange,
  className,
}: {
  label: string;
  value: string;
  onChange: (code: string) => void;
  className?: string;
}) {
  return (
    <div className={cn("flex items-center justify-between gap-4", className)}>
      <span className="text-xs text-muted-foreground shrink-0">{label}</span>
      <Select2
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={label}
        align="end"
        contentClassName="w-56"
        className="h-8 w-40 shrink-0 px-2.5 text-xs"
      >
        {LANGUAGES.map((lang) => (
          <option key={lang.code} value={lang.code}>
            {lang.label}
          </option>
        ))}
      </Select2>
    </div>
  );
}

const STORAGE_KEY = "termix_auth";

/** An empty list means "whichever factors this screen has UI for". */
function parseSecondFactorIds(value: string | null): SecondFactorRef[] {
  const ids = (value ?? "").split(",").filter(Boolean);
  return ids.map((id) => ({ id, pluginId: "", labelKey: "" }));
}
const DESKTOP_MANUAL_LOGOUT_KEY = "termix_desktop_manual_logout";

export function getStoredAuth(): {
  loggedIn: boolean;
  username: string;
} | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function clearStoredAuth() {
  localStorage.removeItem(STORAGE_KEY);
}

export function markDesktopManualLogout() {
  localStorage.setItem(DESKTOP_MANUAL_LOGOUT_KEY, "true");
}

export function clearDesktopManualLogout() {
  localStorage.removeItem(DESKTOP_MANUAL_LOGOUT_KEY);
}

function hasDesktopManualLogout() {
  return localStorage.getItem(DESKTOP_MANUAL_LOGOUT_KEY) === "true";
}

export function storeAuth(username: string) {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({ loggedIn: true, username }),
  );
}

/** A browser login the mobile app asked for goes back to the app. */
async function handOffLogin(
  token?: string | null,
  appCode?: string | null,
): Promise<boolean> {
  if (!pendingAppReturn() || isEmbeddedAuthFrame()) return false;
  if (appCode) return handOffToApp({ code: appCode });
  const value = token || (await getCurrentToken());
  return handOffToApp(value ? { token: value } : { error: "no_token" });
}

type AuthView = "login" | "register" | "reset" | "second-factor" | "external";
type ResetStep = "email" | "code" | "newpass";

interface AuthProps {
  onLogin: (username: string, userId?: string, isAdmin?: boolean) => void;
}

function PasswordInput({
  value,
  onChange,
  placeholder,
  disabled,
  id,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  disabled?: boolean;
  id?: string;
}) {
  const { t } = useTranslation();
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input
        id={id}
        type={show ? "text" : "password"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder ?? "••••••••"}
        disabled={disabled}
        className="pr-9 font-mono"
      />
      <button
        type="button"
        tabIndex={-1}
        onClick={() => setShow((o) => !o)}
        aria-label={show ? t("common.hidePassword") : t("common.showPassword")}
        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
      >
        {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  );
}

function FieldLabel({
  htmlFor,
  children,
}: {
  htmlFor?: string;
  children: React.ReactNode;
}) {
  return (
    <label
      htmlFor={htmlFor}
      className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground"
    >
      {children}
    </label>
  );
}

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <FieldLabel htmlFor={htmlFor}>{label}</FieldLabel>
      {children}
    </div>
  );
}

export function Auth({ onLogin }: AuthProps) {
  const { t } = useTranslation();
  const branding = useBranding();
  const localDesktopAuth = isElectron() && !isInElectronWebView();
  const [view, setView] = useState<AuthView>("login");
  const [loading, setLoading] = useState(false);

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [rememberAllowed, setRememberAllowed] = useState(true);
  const [rememberMe, setRememberMe] = useState(() => {
    try {
      return localStorage.getItem("rememberMe") === "true";
    } catch {
      return false;
    }
  });

  // An empty token means the server holds the pending login in a cookie,
  // which is how a redirect login hands over to the second factor step.
  const [pendingToken, setPendingToken] = useState("");
  const [secondFactors, setSecondFactors] = useState<SecondFactorRef[]>([]);
  const [activeFactorId, setActiveFactorId] = useState("");
  const [authPluginsLoading, setAuthPluginsLoading] = useState(true);
  const retryAuthPlugins = async () => {
    setAuthPluginsLoading(true);
    try {
      await startPreLoginPlugins({ retryFailed: true });
    } finally {
      setAuthPluginsLoading(false);
    }
  };
  const loginMethodUIs = useLoginMethods();
  const secondFactorUIs = useSecondFactors();
  // How to draw each factor, for a step that only got ids (a redirect login).
  const [publicFactors, setPublicFactors] = useState<SecondFactorRef[]>([]);
  const withPrompt = (factor: SecondFactorRef): SecondFactorRef => {
    const known = publicFactors.find((entry) => entry.id === factor.id);
    return {
      ...known,
      ...factor,
      pluginId: factor.pluginId || known?.pluginId || "",
      labelKey: factor.labelKey || known?.labelKey || "",
      prompt: factor.prompt ?? known?.prompt,
    };
  };
  // A server that did not list its factors gets every factor it can draw.
  const shownFactors: SecondFactorRef[] = (
    secondFactors.length > 0
      ? secondFactors
      : [
          ...publicFactors.filter((factor) => canDrawSecondFactor(factor)),
          ...secondFactorUIs
            .filter(
              (ui) => !publicFactors.some((factor) => factor.id === ui.id),
            )
            .map((ui) => ({
              id: ui.id,
              pluginId: ui.pluginId ?? "",
              labelKey: ui.titleKey,
            })),
        ]
  ).map(withPrompt);
  const factorLabel = (factor: SecondFactorRef) =>
    factor.labelKey
      ? t(pluginKey(factor.pluginId, factor.labelKey), {
          defaultValue: factor.id,
        })
      : factor.id;
  const currentFactorId = activeFactorId || shownFactors[0]?.id || "";

  const [resetStep, setResetStep] = useState<ResetStep>("email");
  const [resetCode, setResetCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [resetTempToken, setResetTempToken] = useState("");

  const [language, setLanguage] = useState(() =>
    normalizeLanguageCode(localStorage.getItem("i18nextLng")),
  );

  function handleLanguageChange(code: string) {
    const language = rememberLoginLanguage(code);
    void changeAppLanguage(language)
      .then((language) => setLanguage(language))
      .catch(() => {});
  }

  const [registrationAllowed, setRegistrationAllowed] = useState(true);
  const [inviteToken, setInviteToken] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get("invite"),
  );
  const [passwordLoginAllowed, setPasswordLoginAllowed] = useState(true);
  const [passwordResetAllowed, setPasswordResetAllowed] = useState(true);
  const [authMethods, setAuthMethods] = useState<PublicLoginMethod[]>([]);
  const [authMethodsLoaded, setAuthMethodsLoaded] = useState(false);
  const inlineMethodIds = new Set([
    ...loginMethodUIs
      .filter((ui) => ui.placement === "inline")
      .map((ui) => ui.id),
    ...authMethods
      .filter((method) => method.placement === "inline")
      .map((method) => method.id),
  ]);
  const inlineMethods = authMethods.filter((method) =>
    inlineMethodIds.has(method.id),
  );
  const externalMethods = authMethods.filter(
    (method) => method.id !== "password" && !inlineMethodIds.has(method.id),
  );
  const silentSigninHandledRef = useRef(false);
  const proxySigninHandledRef = useRef(false);
  const [firstUser, setFirstUser] = useState(false);
  const [dbConnectionFailed, setDbConnectionFailed] = useState(false);
  const [dbHealthChecking, setDbHealthChecking] = useState(
    () => !localDesktopAuth || !hasDesktopManualLogout(),
  );
  const [webviewAuthSuccess, setWebviewAuthSuccess] = useState(false);
  const [desktopManualLogoutActive, setDesktopManualLogoutActive] = useState(
    () => localDesktopAuth && hasDesktopManualLogout(),
  );

  // Electron, non-iframed only: the desktop app owns an embedded local
  // backend with an auto-provisioned local user, so it should never show
  // username/password registration for that local surface. null means the
  // auto-session probe is still in flight; true means the probe settled
  // without a session and the local recovery panel can render.
  const [desktopAutoSessionDone, setDesktopAutoSessionDone] = useState<
    boolean | null
  >(!localDesktopAuth || hasDesktopManualLogout() ? true : null);
  const [desktopAutoSessionRetries, setDesktopAutoSessionRetries] = useState(0);
  // Set only when the Electron main process reports that the embedded
  // backend died for good, which is the one case where retrying the
  // auto-session forever is wrong.
  const [embeddedServerFailure, setEmbeddedServerFailure] =
    useState<EmbeddedServerFailure | null>(null);

  useEffect(() => {
    if (proxySigninHandledRef.current || isElectron()) return;
    proxySigninHandledRef.current = true;
    requestTrustedProxyLogin()
      .then(async (result) => {
        if (!result.enabled || !result.success) return;
        if (await handOffLogin(result.token, result.app_code)) return;
        storeAuth(result.username || "");
        onLogin(
          result.username || "",
          result.userId || undefined,
          !!result.is_admin,
        );
      })
      .catch(() => {
        // Leave the login screen visible. The backend logs the reason without
        // exposing trusted proxy configuration to an untrusted client.
      });
  }, [onLogin]);

  useEffect(() => {
    try {
      localStorage.setItem("rememberMe", rememberMe.toString());
    } catch {
      // Ignore storage failures; auth state still works for the current session.
    }
  }, [rememberMe]);

  useEffect(() => {
    if (!isInElectronWebView()) return;

    const handleExternalBrowserResult = (event: MessageEvent) => {
      if (event.source !== window.parent) return;
      if (!event.data || typeof event.data !== "object") return;
      if (event.data.type !== "OIDC_SYSTEM_BROWSER_AUTH_RESULT") return;

      if (event.data.success) return;
      setLoading(false);
      if (event.data.secondFactor) {
        enterSecondFactorStep(
          event.data.tempToken ?? "",
          parseSecondFactorIds(event.data.factors ?? null),
        );
        return;
      }
      toast.error(event.data.error || t("errors.failedExternalLogin"));
    };

    window.addEventListener("message", handleExternalBrowserResult);
    return () =>
      window.removeEventListener("message", handleExternalBrowserResult);
  }, [t]);

  useEffect(() => {
    if (localDesktopAuth) {
      setAuthMethodsLoaded(true);
      return;
    }
    getRegistrationAllowed()
      .then((res) => setRegistrationAllowed(res.allowed))
      .catch(() => {});
    getPasswordLoginAllowed()
      .then((res) => setPasswordLoginAllowed(res.allowed))
      .catch(() => {});
    getPasswordResetAllowed()
      .then((allowed) => setPasswordResetAllowed(allowed))
      .catch(() => setPasswordResetAllowed(false));
    // Plugins that draw login or second-factor UI load before sign-in.
    void startPreLoginPlugins()
      .catch(() => {})
      .finally(() => setAuthPluginsLoading(false));
    getRememberDeviceAllowed()
      .then((allowed) => {
        setRememberAllowed(allowed);
        if (!allowed) setRememberMe(false);
      })
      .catch(() => {});
    getPublicSecondFactors()
      .then((factors) => setPublicFactors(factors))
      .catch(() => {});
    getLoginMethods()
      .then((methods) => setAuthMethods(methods))
      .catch(() => setAuthMethods([]))
      .finally(() => setAuthMethodsLoaded(true));
  }, [localDesktopAuth]);

  useEffect(() => {
    // Runs once the auto-session probe has settled (immediately outside
    // Electron, since it starts at true there; after the probe resolves in
    // Electron). Waiting avoids flashing a login screen the user is about
    // to skip past via auto-login.
    if (desktopAutoSessionDone !== true) return;
    if (localDesktopAuth) {
      setDbHealthChecking(false);
      return;
    }
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    // Right after a server update/restart (or behind a reverse proxy that's
    // still warming up), the very first request can transiently fail even
    // though the backend/database is fine seconds later. A single failure
    // here used to permanently show the "could not connect to the database"
    // screen, forcing users to manually reload -- sometimes repeatedly.
    // Retry a few times with backoff before treating it as a real failure.
    const maxAttempts = 5;
    const attempt = (attemptNumber: number) => {
      getSetupRequired()
        .then((res) => {
          if (cancelled) return;
          if (res.setup_required) {
            setFirstUser(true);
            setView("register");
          }
          setDbConnectionFailed(false);
          setDbHealthChecking(false);
        })
        .catch(() => {
          if (cancelled) return;
          // Past the first few tries, show the error but keep checking, so
          // the page moves on by itself once the server is back.
          if (attemptNumber >= maxAttempts) {
            setDbConnectionFailed(true);
            setDbHealthChecking(false);
          }
          const delay = Math.min(500 * 2 ** attemptNumber, 5000);
          retryTimer = setTimeout(() => {
            if (!cancelled) attempt(attemptNumber + 1);
          }, delay);
        });
    };

    setDbHealthChecking(true);
    attempt(0);

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [desktopAutoSessionDone, localDesktopAuth]);

  // A cold first launch spawns the embedded backend as a separate process
  // that can take anywhere from a couple seconds to much longer to finish
  // booting (DB init, SSL, antivirus scanning a freshly-unpacked binary,
  // slow disks, etc.) -- well after the renderer has already mounted. The
  // embedded backend is bundled, always-on infrastructure, not something
  // that can be "not there" -- it always eventually comes up. So a
  // "retry" outcome (connection error, not a real verdict) is retried
  // forever with capped backoff rather than ever giving up and falling
  // through to the login form: that form is not a valid destination for a
  // standalone install with no remote sync configured. Only a definitive
  // "declined" stops retrying and shows a local recovery panel.
  useEffect(() => {
    if (desktopAutoSessionDone !== null) return;
    if (embeddedServerFailure) return;
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    // "Retry forever" holds only while the backend could still be booting.
    // If the main process reports that it exited -- a port conflict being
    // by far the most common cause -- there is nothing left to wait for, so
    // the reason is shown instead of an unending spinner.
    const retryUnlessBackendIsGone = async () => {
      const failure = await getEmbeddedServerFailure();
      if (cancelled) return;
      if (failure) {
        setEmbeddedServerFailure(failure);
        return;
      }
      const delay = Math.min(1000 * 2 ** desktopAutoSessionRetries, 10000);
      retryTimer = setTimeout(() => {
        if (!cancelled) setDesktopAutoSessionRetries((c) => c + 1);
      }, delay);
    };

    requestDesktopAutoSession()
      .then((outcome) => {
        if (cancelled) return;
        if (outcome.kind === "success") {
          storeAuth(outcome.data.username || "");
          clearDesktopManualLogout();
          onLogin(
            outcome.data.username || "",
            outcome.data.userId || undefined,
            !!outcome.data.is_admin,
          );
          return;
        }
        if (outcome.kind === "retry") {
          void retryUnlessBackendIsGone();
          return;
        }
        setDesktopAutoSessionDone(true);
      })
      .catch(() => {
        if (cancelled) return;
        void retryUnlessBackendIsGone();
      });
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [
    desktopAutoSessionDone,
    desktopAutoSessionRetries,
    embeddedServerFailure,
    onLogin,
  ]);

  useEffect(() => {
    if (!authMethodsLoaded) return;
    if (
      !passwordLoginAllowed &&
      externalMethods.length > 0 &&
      view === "login"
    ) {
      setView("external");
    }
  }, [authMethodsLoaded, passwordLoginAllowed, externalMethods.length, view]);

  useEffect(() => {
    if (!inviteToken) return;
    setView("register");
    checkUserInvite(inviteToken)
      .then((result) => {
        if (result.valid) return;
        toast.error(t("auth.inviteInvalid"));
        setInviteToken(null);
      })
      .catch(() => {});
    // Only on the first render: the token comes from the link.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const success = urlParams.get("success");
    const error = urlParams.get("error");
    if (urlParams.get("second_factor") === "1") {
      enterSecondFactorStep(
        urlParams.get("temp_token") ?? "",
        parseSecondFactorIds(urlParams.get("second_factors")),
      );
      window.history.replaceState({}, document.title, window.location.pathname);
      return;
    }
    if (error) {
      if (error === "registration_disabled")
        toast.error(t("messages.registrationDisabled"));
      else if (error === "user_not_allowed")
        toast.error(t("messages.userNotAllowed"));
      else if (error === "account_disabled")
        toast.error(t("auth.accountDisabled"));
      else if (error === "account_pending")
        toast.error(t("auth.accountPending"));
      else if (error === "second_factor_unavailable")
        toast.error(t("auth.secondFactorUnavailable"));
      else toast.error(`${t("errors.externalAuthFailed")}: ${error}`);
      window.history.replaceState({}, document.title, window.location.pathname);
      return;
    }
    if (success) {
      if (isInMobileWebView()) {
        // The OIDC callback authenticated via an HttpOnly cookie on this origin,
        // so the token isn't in localStorage. Prefer a token passed in the URL
        // (termix-mobile:-origin callbacks include one), otherwise read it back
        // from the cookie via /users/me/token before handing it to the app.
        const postToken = (token: string) => {
          (window as EmbeddedFrameWindow).ReactNativeWebView?.postMessage(
            JSON.stringify({ type: "AUTH_SUCCESS", token }),
          );
          setWebviewAuthSuccess(true);
          window.history.replaceState(
            {},
            document.title,
            window.location.pathname,
          );
        };
        const urlToken = urlParams.get("token");
        if (urlToken) {
          postToken(urlToken);
        } else {
          getCurrentToken()
            .then((token) => postToken(token ?? ""))
            .catch(() => postToken(""));
        }
        return;
      }
      if (isInElectronWebView()) {
        // Electron Remote Sync embeds the remote server in an iframe. The
        // OIDC callback authenticates by setting the remote origin's
        // HttpOnly cookie, so read the JWT back before notifying the parent.
        const target = desktopParentTarget();
        if (!target) return;
        const postToken = (token: string | null) => {
          window.parent.postMessage(
            {
              type: "AUTH_SUCCESS",
              source: "oidc_callback",
              platform: "desktop",
              token,
              timestamp: Date.now(),
            },
            target,
          );
          setWebviewAuthSuccess(true);
          window.history.replaceState(
            {},
            document.title,
            window.location.pathname,
          );
        };
        const urlToken = urlParams.get("token");
        if (urlToken) {
          postToken(urlToken);
        } else {
          getCurrentToken()
            .then((token) => postToken(token ?? null))
            .catch(() => postToken(null));
        }
        return;
      }
      void handOffLogin(urlParams.get("token")).then((handedOff) => {
        if (handedOff) return;
        getUserInfo()
          .then((meRes) => {
            storeAuth(meRes.username || "");
            clearDesktopManualLogout();
            onLogin(
              meRes.username || "",
              meRes.userId || undefined,
              !!meRes.is_admin,
            );
            window.history.replaceState(
              {},
              document.title,
              window.location.pathname,
            );
          })
          .catch(() => {
            toast.error(t("errors.failedUserInfo"));
          });
      });
    }
  }, [onLogin, t]);

  function resetAll() {
    setUsername("");
    setPassword("");
    setConfirmPassword("");
    setResetStep("email");
    setResetCode("");
    setNewPassword("");
    setConfirmNewPassword("");
    setResetTempToken("");
    setPendingToken("");
  }

  function switchView(v: AuthView) {
    const currentUsername = username;
    resetAll();
    if (v === "reset") setUsername(currentUsername);
    setView(v);
  }

  function continueLocalDesktopSession() {
    clearDesktopManualLogout();
    setDesktopManualLogoutActive(false);
    setDesktopAutoSessionRetries(0);
    setDesktopAutoSessionDone(null);
  }

  function enterSecondFactorStep(
    tempToken: string,
    factors: SecondFactorRef[] = [],
  ) {
    setPendingToken(tempToken);
    setSecondFactors(factors);
    setActiveFactorId(factors[0]?.id ?? "");
    setLoading(false);
    setView("second-factor");
  }

  function showLoginError(err: unknown, fallbackKey: string) {
    const error = err as {
      message?: string;
      response?: { data?: { error?: string; code?: string } };
    };
    if (error?.response?.data?.code === "SESSION_EXPIRED") {
      setView("login");
      toast.error(t("errors.sessionExpired"));
      return;
    }
    if (error?.response?.data?.code === "second_factor_unavailable") {
      toast.error(t("auth.secondFactorUnavailable"));
      return;
    }
    if (error?.response?.data?.code === "external_login_required") {
      toast.error(t("auth.externalLoginRequired"));
      return;
    }
    if (error?.response?.data?.code === "account_disabled") {
      toast.error(t("auth.accountDisabled"));
      return;
    }
    if (error?.response?.data?.code === "account_pending") {
      toast.error(t("auth.accountPending"));
      return;
    }
    toast.error(
      error?.response?.data?.error || error?.message || t(fallbackKey),
    );
  }

  /**
   * Every login ends here: the second-factor step, a hand-off to the mobile
   * or desktop shell, or signing in this window.
   */
  async function finishLogin(
    res: LoginResponse,
    source: string,
    options: { fallbackUsername?: string; successKey?: string } = {},
  ) {
    if (res?.requires_totp || res?.requires_second_factor) {
      enterSecondFactorStep(res.temp_token ?? "", res.second_factors);
      return;
    }
    if (!res?.success) throw new Error(t("errors.loginFailed"));
    if (isInMobileWebView()) {
      // Native-app requests get the JWT in the login response body.
      const token = res?.token ?? "";
      (window as EmbeddedFrameWindow).ReactNativeWebView?.postMessage(
        JSON.stringify({ type: "AUTH_SUCCESS", token }),
      );
      setWebviewAuthSuccess(true);
      return;
    }
    const desktopTarget = isInElectronWebView() ? desktopParentTarget() : null;
    if (desktopTarget) {
      // The iframe never sends X-Electron-App, so the JWT only lands in an
      // HttpOnly cookie on this origin. Read it back for the parent window.
      const token = res?.token ?? (await getCurrentToken());
      window.parent.postMessage(
        {
          type: "AUTH_SUCCESS",
          source,
          platform: "desktop",
          token: token ?? null,
          timestamp: Date.now(),
        },
        desktopTarget,
      );
      setWebviewAuthSuccess(true);
      return;
    }
    if (await handOffLogin(res?.token, res?.app_code)) return;
    const meRes = await getUserInfo();
    const name =
      meRes.username || res.username || options.fallbackUsername || "";
    storeAuth(name);
    clearDesktopManualLogout();
    toast.success(t(options.successKey ?? "messages.loginSuccess"));
    onLogin(name, meRes.userId || undefined, !!meRes.is_admin);
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    if (!username.trim()) {
      toast.error(t("errors.requiredField"));
      return;
    }
    setLoading(true);
    try {
      const res = await loginUser(username.trim(), password, rememberMe);
      await finishLogin(res, "auth_component", {
        fallbackUsername: username.trim(),
      });
    } catch (err: unknown) {
      showLoginError(err, "errors.unknownError");
    } finally {
      setLoading(false);
    }
  }

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    if (!username.trim()) {
      toast.error(t("errors.requiredField"));
      return;
    }
    if (password.length < 6) {
      toast.error(t("errors.minLength", { min: 6 }));
      return;
    }
    if (password !== confirmPassword) {
      toast.error(t("errors.passwordMismatch"));
      return;
    }
    setLoading(true);
    try {
      if (inviteToken) {
        await acceptUserInvite(inviteToken, username.trim(), password);
        setInviteToken(null);
        window.history.replaceState(
          {},
          document.title,
          window.location.pathname,
        );
      } else {
        await registerUser(username.trim(), password);
      }
      const res = await loginUser(username.trim(), password, rememberMe);
      await finishLogin(res, "auth_component", {
        fallbackUsername: username.trim(),
        successKey: "messages.registrationSuccess",
      });
    } catch (err: unknown) {
      showLoginError(err, "errors.unknownError");
    } finally {
      setLoading(false);
    }
  }

  /** Form login for any method: LDAP, a plugin's form, ... */
  async function submitMethod(
    methodId: string,
    body: Record<string, unknown>,
    instanceId?: string,
  ) {
    setLoading(true);
    try {
      const res = await submitLoginMethod(
        methodId,
        { ...body, rememberMe },
        instanceId,
      );
      await finishLogin(res, "method_auth_component");
    } catch (err: unknown) {
      showLoginError(err, "errors.loginFailed");
    } finally {
      setLoading(false);
    }
  }

  async function completeMethodResponse(
    response: Record<string, unknown>,
    source = "method_auth_component",
  ) {
    await finishLogin(response as LoginResponse, source);
  }

  async function verifyActiveFactor(body: Record<string, unknown>) {
    setLoading(true);
    try {
      const res = await verifySecondFactor(currentFactorId, {
        ...body,
        rememberMe,
        ...(pendingToken ? { temp_token: pendingToken } : {}),
      });
      await finishLogin(res, "second_factor_auth_component", {
        fallbackUsername: username,
      });
    } catch (err: unknown) {
      showLoginError(err, "errors.invalidTotpCode");
    } finally {
      setLoading(false);
    }
  }

  async function handleResetInitiate(e: React.FormEvent) {
    e.preventDefault();
    if (!username.trim()) {
      toast.error(t("errors.requiredField"));
      return;
    }
    setLoading(true);
    try {
      await initiatePasswordReset(username.trim());
      setResetStep("code");
      toast.success(t("messages.resetCodeSent"));
    } catch (err: unknown) {
      const error = err as {
        message?: string;
        response?: { data?: { error?: string } };
      };
      toast.error(
        error?.response?.data?.error ||
          error?.message ||
          t("errors.failedPasswordReset"),
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleResetVerify(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await verifyPasswordResetCode(username.trim(), resetCode);
      setResetTempToken(res.tempToken as string);
      setResetStep("newpass");
      toast.success(t("messages.codeVerified"));
    } catch (err: unknown) {
      const error = err as {
        message?: string;
        response?: { data?: { error?: string } };
      };
      toast.error(
        error?.response?.data?.error ||
          error?.message ||
          t("errors.failedVerifyCode"),
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleResetComplete(e: React.FormEvent) {
    e.preventDefault();
    if (newPassword.length < 6) {
      toast.error(t("errors.minLength", { min: 6 }));
      return;
    }
    if (newPassword !== confirmNewPassword) {
      toast.error(t("errors.passwordMismatch"));
      return;
    }
    setLoading(true);
    try {
      await completePasswordReset(username.trim(), resetTempToken, newPassword);
      toast.success(t("messages.passwordResetSuccess"));
      switchView("login");
    } catch (err: unknown) {
      const error = err as {
        message?: string;
        response?: { data?: { error?: string } };
      };
      toast.error(
        error?.response?.data?.error ||
          error?.message ||
          t("errors.failedCompleteReset"),
      );
    } finally {
      setLoading(false);
    }
  }

  /**
   * Sends the browser to a redirect login method. Inside the desktop app
   * the system browser does it instead, so captcha stages render and the
   * callback comes back to a local port.
   */
  const startRedirect = useCallback(
    async (methodId: string, instanceId?: string) => {
      setLoading(true);
      try {
        const callbackPort = 17832 + Math.floor(Math.random() * 100);
        const desktopTarget = isInElectronWebView()
          ? desktopParentTarget()
          : null;
        if (desktopTarget) {
          const authUrl = await startLoginRedirect(methodId, {
            instanceId,
            rememberMe,
            desktopCallbackPort: callbackPort,
          });
          if (!authUrl) throw new Error(t("errors.invalidAuthUrl"));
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
        if (isElectron()) {
          const electronAPI = (
            window as unknown as {
              electronAPI?: {
                externalBrowserLogin?: (
                  authUrl: string,
                  port: number,
                ) => Promise<{
                  success: boolean;
                  token?: string;
                  error?: string;
                  secondFactor?: boolean;
                  tempToken?: string;
                  factors?: string;
                }>;
              };
            }
          ).electronAPI;
          if (electronAPI?.externalBrowserLogin) {
            const authUrl = await startLoginRedirect(methodId, {
              instanceId,
              rememberMe,
              desktopCallbackPort: callbackPort,
            });
            if (!authUrl) throw new Error(t("errors.invalidAuthUrl"));
            const result = await electronAPI.externalBrowserLogin(
              authUrl,
              callbackPort,
            );
            if (result.success && result.token) {
              localStorage.setItem("jwt", result.token);
              window.location.reload();
              return;
            }
            if (result.secondFactor) {
              enterSecondFactorStep(
                result.tempToken ?? "",
                parseSecondFactorIds(result.factors ?? null),
              );
              return;
            }
            throw new Error(result.error || t("errors.failedExternalLogin"));
          }
        }
        const appReturn = isEmbeddedAuthFrame() ? null : pendingAppReturn();
        const authUrl = await startLoginRedirect(methodId, {
          instanceId,
          rememberMe,
          ...(appReturn ? { appCallbackUrl: appReturn } : {}),
        });
        if (!authUrl || authUrl === "undefined")
          throw new Error(t("errors.invalidAuthUrl"));
        window.location.replace(authUrl);
      } catch (err: unknown) {
        showLoginError(err, "errors.failedExternalLogin");
        setLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rememberMe, t],
  );

  /** Draws a login method with the UI its plugin (or core) registered. */
  function renderLoginMethod(method: PublicLoginMethod) {
    const ui = loginMethodUIs.find((candidate) => candidate.id === method.id);
    const props = {
      methodId: method.id,
      instances: method.instances,
      rememberMe,
      disabled: loading,
      username,
      view: view === "external" ? ("external" as const) : ("password" as const),
      submit: (body: Record<string, unknown>, instanceId?: string) =>
        submitMethod(method.id, body, instanceId),
      startRedirect: (instanceId?: string) =>
        startRedirect(method.id, instanceId),
      complete: (response: Record<string, unknown>) =>
        completeMethodResponse(response).catch((err) =>
          showLoginError(err, "errors.loginFailed"),
        ),
    };
    if (ui?.component) {
      const Component = ui.component;
      return <Component key={method.id} {...props} />;
    }
    // Drawn from what the server describes; no plugin code runs here.
    return (
      <PluginLoginMethodView
        key={method.id}
        method={method}
        view={props.view}
        disabled={loading}
        username={username}
        submit={props.submit}
        startRedirect={(instanceId) =>
          void startRedirect(method.id, instanceId)
        }
      />
    );
  }

  useEffect(() => {
    if (!authMethodsLoaded || silentSigninHandledRef.current) return;

    // A login method may ask to start without a click (the sso plugin's
    // silent sign-in setting); ?silentSignin asks for it once.
    const autoStart = externalMethods
      .filter((method) => method.kind === "redirect")
      .flatMap((method) =>
        method.instances
          .filter((instance) => instance.autoStart)
          .map((instance) => ({ method, instance })),
      )[0];
    const urlTriggered = shouldTriggerSilentSignin(window.location.search);
    if (!urlTriggered && !autoStart) return;

    if (urlTriggered) {
      const nextSearch = removeSilentSigninFromSearch(window.location.search);
      window.history.replaceState(
        {},
        document.title,
        `${window.location.pathname}${nextSearch}${window.location.hash}`,
      );
    }

    silentSigninHandledRef.current = true;

    const redirectMethod = externalMethods.find(
      (method) => method.kind === "redirect" && method.instances.length > 0,
    );
    const target =
      autoStart ??
      (redirectMethod
        ? { method: redirectMethod, instance: redirectMethod.instances[0] }
        : null);
    if (target && !isElectron()) {
      void startRedirect(target.method.id, target.instance.id);
      return;
    }

    if (urlTriggered) {
      toast.info(t("errors.silentSigninExternalUnavailable"));
    }
  }, [startRedirect, authMethodsLoaded, externalMethods, t]);

  // Electron, non-iframed: wait for the auto-session probe before rendering
  // anything, so a standalone desktop install never flashes a login form
  // it's about to skip past.
  if (embeddedServerFailure) {
    const detail =
      embeddedServerFailure.reason === "port-in-use"
        ? embeddedServerFailure.port !== null
          ? t("messages.embeddedServerPortInUse", {
              port: embeddedServerFailure.port,
            })
          : t("messages.embeddedServerPortInUseUnknownPort")
        : embeddedServerFailure.reason === "old-database"
          ? t("messages.embeddedServerOldDatabase")
          : embeddedServerFailure.reason === "native-module"
            ? t("messages.embeddedServerNativeModule")
            : t("messages.embeddedServerCrashed");

    return (
      <div className="fixed inset-0 flex items-center justify-center bg-background p-6">
        <div className="flex flex-col gap-5 p-6 border border-border bg-card max-w-sm w-full">
          <div className="flex flex-col gap-1">
            <p className="font-bold text-destructive">
              {t("errors.embeddedServerFailed")}
            </p>
            <p className="text-sm text-muted-foreground">{detail}</p>
          </div>
          {embeddedServerFailure.lines.length > 0 && (
            <div className="flex flex-col gap-1">
              <p className="text-xs text-muted-foreground">
                {t("messages.embeddedServerLastLines")}
              </p>
              <pre className="max-h-48 overflow-auto border border-border bg-background p-2 text-xs whitespace-pre-wrap break-all select-text">
                {embeddedServerFailure.lines.join("\n")}
              </pre>
            </div>
          )}
          {canOpenLogFolder() && (
            <Button
              type="button"
              variant="outline"
              onClick={() => void openLogFolder()}
            >
              {t("messages.embeddedServerOpenLogFolder")}
            </Button>
          )}
          <LanguageRow
            label={t("common.language")}
            value={language}
            onChange={handleLanguageChange}
            className="pt-2 border-t border-border"
          />
        </div>
      </div>
    );
  }

  if (
    isElectron() &&
    !isInElectronWebView() &&
    desktopAutoSessionDone === null
  ) {
    return <LoadingState className="fixed inset-0 bg-background" />;
  }

  if (webviewAuthSuccess || (isInElectronWebView() && webviewAuthSuccess))
    return (
      <div className="fixed inset-0 flex items-center justify-center bg-background">
        <div className="text-center">
          <CheckCircle2 className="size-12 text-accent-brand mx-auto mb-4" />
          <p className="text-muted-foreground">{t("auth.redirectingToApp")}</p>
        </div>
      </div>
    );

  if (dbConnectionFailed)
    return (
      <div className="fixed inset-0 flex items-center justify-center bg-background p-6">
        <div className="flex flex-col gap-5 p-6 border border-border bg-card max-w-sm w-full">
          <div className="flex flex-col gap-1">
            <p className="font-bold text-destructive">
              {t("errors.databaseConnection")}
            </p>
            <p className="text-sm text-muted-foreground">
              {t("messages.databaseConnectionFailed")}
            </p>
          </div>
          <Button
            variant="outline"
            onClick={() => window.location.reload()}
            className="border-accent-brand/40 text-accent-brand hover:bg-accent-brand/10 hover:text-accent-brand dark:border-accent-brand/40 dark:bg-transparent dark:hover:bg-accent-brand/10"
          >
            {t("common.refresh")}
          </Button>
          <LanguageRow
            label={t("common.language")}
            value={language}
            onChange={handleLanguageChange}
            className="pt-2 border-t border-border"
          />
        </div>
      </div>
    );

  if (dbHealthChecking)
    return <LoadingState className="fixed inset-0 bg-background" />;

  if (localDesktopAuth)
    return (
      <div className="fixed inset-0 flex flex-col bg-background overflow-hidden">
        <div className="flex flex-1 overflow-hidden">
          <BrandPanel
            logo={branding.logo}
            appName={branding.appName}
            tagline={branding.tagline || t("auth.tagline")}
          />

          <div className="flex flex-1 items-center justify-center p-6 overflow-y-auto relative">
            <div className="w-full max-w-[380px] flex flex-col gap-6 border border-border bg-card p-5">
              <CompactBrand logo={branding.logo} appName={branding.appName} />
              <div className="flex flex-col gap-5">
                <div className="flex flex-col gap-1">
                  <h1 className="text-xl font-bold">
                    {desktopManualLogoutActive
                      ? t("auth.localDesktopSignedOut")
                      : t("auth.localDesktopUnavailable")}
                  </h1>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    {desktopManualLogoutActive
                      ? t("auth.localDesktopSignedOutDesc")
                      : t("auth.localDesktopUnavailableDesc")}
                  </p>
                </div>
                <Button
                  type="button"
                  variant={desktopManualLogoutActive ? "outline" : "default"}
                  className="w-full"
                  onClick={continueLocalDesktopSession}
                >
                  {desktopManualLogoutActive
                    ? t("auth.continueLocalDesktop")
                    : t("auth.retryLocalDesktop")}
                </Button>
                <Separator />
                <LanguageRow
                  label={t("common.language")}
                  value={language}
                  onChange={handleLanguageChange}
                  className="pt-1"
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    );

  const TAB_ITEMS: { id: AuthView; label: string; show: boolean }[] = [
    {
      id: "login",
      label: t("common.login"),
      show: passwordLoginAllowed && !firstUser,
    },
    {
      id: "register",
      label: t("common.register"),
      show:
        !!inviteToken ||
        ((passwordLoginAllowed || firstUser) && registrationAllowed),
    },
    {
      id: "external",
      label: t("auth.external"),
      show: externalMethods.length > 0,
    },
  ];

  return (
    <div className="fixed inset-0 flex flex-col bg-background overflow-hidden">
      <div className="flex flex-1 overflow-hidden">
        <BrandPanel
          logo={branding.logo}
          appName={branding.appName}
          tagline={branding.tagline || t("auth.tagline")}
        />

        {/* Right panel */}
        <div className="flex flex-1 items-center justify-center p-6 overflow-y-auto relative">
          <div className="w-full max-w-[380px] flex flex-col gap-6 border border-border bg-card p-5">
            <CompactBrand logo={branding.logo} appName={branding.appName} />
            {/* TOTP view */}
            {view === "second-factor" && (
              <div className="flex flex-col gap-5">
                <div className="flex flex-col gap-1">
                  <h1 className="text-xl font-bold">
                    {t("auth.twoFactorAuth")}
                  </h1>
                  <p className="text-xs text-muted-foreground">
                    {t("auth.enterCode")}
                  </p>
                </div>
                {shownFactors.length > 1 && (
                  <div className="flex border border-border overflow-hidden">
                    {shownFactors.map((factor) => {
                      const ui = secondFactorUIs.find(
                        (candidate) => candidate.id === factor.id,
                      );
                      return (
                        <button
                          key={factor.id}
                          type="button"
                          onClick={() => setActiveFactorId(factor.id)}
                          className={`flex-1 py-2 text-xs font-bold uppercase tracking-widest transition-colors ${currentFactorId === factor.id ? "bg-accent-brand text-background" : "text-muted-foreground hover:text-foreground hover:bg-muted"}`}
                        >
                          {ui && !factor.labelKey
                            ? t(ui.titleKey)
                            : factorLabel(factor)}
                        </button>
                      );
                    })}
                  </div>
                )}
                {(() => {
                  const ui = secondFactorUIs.find(
                    (candidate) => candidate.id === currentFactorId,
                  );
                  const current = shownFactors.find(
                    (factor) => factor.id === currentFactorId,
                  );
                  if (
                    !ui?.component &&
                    current &&
                    canDrawSecondFactor(current)
                  ) {
                    return (
                      <PluginSecondFactorView
                        key={currentFactorId}
                        factor={current}
                        disabled={loading}
                        verify={verifyActiveFactor}
                        challenge={() =>
                          challengeSecondFactor(
                            currentFactorId,
                            pendingToken || undefined,
                          )
                        }
                        cancel={() => switchView("login")}
                      />
                    );
                  }
                  if (!ui?.component) {
                    return (
                      <div className="space-y-2" aria-live="polite">
                        <p className="text-xs text-muted-foreground">
                          {t(
                            authPluginsLoading
                              ? "common.loading"
                              : "auth.secondFactorNoUI",
                          )}
                        </p>
                        <Button
                          variant="outline"
                          type="button"
                          disabled={authPluginsLoading}
                          onClick={() =>
                            void retryAuthPlugins().catch(() => {})
                          }
                          className="border-accent-brand/40 text-accent-brand hover:bg-accent-brand/10 hover:text-accent-brand dark:border-accent-brand/40 dark:bg-transparent dark:hover:bg-accent-brand/10"
                        >
                          {t("auth.retrySecondFactorUI")}
                        </Button>
                      </div>
                    );
                  }
                  const Component = ui.component;
                  return (
                    <Component
                      key={currentFactorId}
                      factorId={currentFactorId}
                      rememberMe={rememberMe}
                      disabled={loading}
                      verify={verifyActiveFactor}
                      challenge={() =>
                        challengeSecondFactor(
                          currentFactorId,
                          pendingToken || undefined,
                        )
                      }
                      cancel={() => switchView("login")}
                    />
                  );
                })()}
              </div>
            )}

            {/* Reset password view */}
            {view === "reset" && (
              <div className="flex flex-col gap-5">
                <button
                  onClick={() => switchView("login")}
                  className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors w-fit"
                >
                  <ArrowLeft className="size-3.5" />
                  {t("common.back")}
                </button>
                <div className="flex flex-col gap-1">
                  <h1 className="text-xl font-bold">
                    {t("auth.forgotPassword")}
                  </h1>
                  <p className="text-xs text-muted-foreground">
                    {t("auth.resetCodeDesc")}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {(["email", "code", "newpass"] as ResetStep[]).map(
                    (step, i) => {
                      const stepIdx = ["email", "code", "newpass"].indexOf(
                        resetStep,
                      );
                      const done = i < stepIdx;
                      const active = i === stepIdx;
                      return (
                        <div
                          key={step}
                          className="flex items-center gap-2 flex-1"
                        >
                          <div
                            className={`size-5 flex items-center justify-center text-[10px] font-bold border transition-colors ${done ? "bg-accent-brand border-accent-brand text-background" : active ? "border-accent-brand text-accent-brand" : "border-border text-muted-foreground"}`}
                          >
                            {done ? <CheckCircle2 className="size-3" /> : i + 1}
                          </div>
                          {i < 2 && (
                            <div
                              className={`h-px flex-1 transition-colors ${done ? "bg-accent-brand" : "bg-border"}`}
                            />
                          )}
                        </div>
                      );
                    },
                  )}
                </div>
                {resetStep === "email" && (
                  <form
                    onSubmit={handleResetInitiate}
                    className="flex flex-col gap-4"
                  >
                    <Field label={t("common.username")} htmlFor="reset-user">
                      <Input
                        id="reset-user"
                        autoCapitalize="none"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder={t("placeholders.username")}
                        disabled={loading}
                      />
                    </Field>
                    <Button
                      type="submit"
                      className="w-full bg-accent-brand hover:bg-accent-brand/90 text-background font-bold"
                      disabled={loading}
                    >
                      {loading ? t("common.loading") : t("auth.sendResetCode")}
                    </Button>
                  </form>
                )}
                {resetStep === "code" && (
                  <form
                    onSubmit={handleResetVerify}
                    className="flex flex-col gap-4"
                  >
                    <Field label={t("auth.resetCode")} htmlFor="reset-code">
                      <Input
                        id="reset-code"
                        value={resetCode}
                        onChange={(e) =>
                          setResetCode(e.target.value.replace(/\D/g, ""))
                        }
                        placeholder="000000"
                        maxLength={6}
                        className="text-center font-mono text-lg tracking-widest"
                        disabled={loading}
                      />
                    </Field>
                    <Button
                      type="submit"
                      className="w-full bg-accent-brand hover:bg-accent-brand/90 text-background font-bold"
                      disabled={loading || resetCode.length !== 6}
                    >
                      {loading
                        ? t("common.loading")
                        : t("auth.verifyCodeButton")}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      className="w-full"
                      onClick={() => setResetStep("email")}
                      disabled={loading}
                    >
                      {t("common.back")}
                    </Button>
                  </form>
                )}
                {resetStep === "newpass" && (
                  <form
                    onSubmit={handleResetComplete}
                    className="flex flex-col gap-4"
                  >
                    <Field label={t("auth.newPassword")} htmlFor="new-pass">
                      <PasswordInput
                        id="new-pass"
                        value={newPassword}
                        onChange={setNewPassword}
                        disabled={loading}
                      />
                    </Field>
                    <Field
                      label={t("auth.confirmNewPassword")}
                      htmlFor="confirm-new-pass"
                    >
                      <PasswordInput
                        id="confirm-new-pass"
                        value={confirmNewPassword}
                        onChange={setConfirmNewPassword}
                        disabled={loading}
                      />
                    </Field>
                    <Button
                      type="submit"
                      className="w-full bg-accent-brand hover:bg-accent-brand/90 text-background font-bold"
                      disabled={loading}
                    >
                      {loading
                        ? t("common.loading")
                        : t("auth.resetPasswordButton")}
                    </Button>
                  </form>
                )}
              </div>
            )}

            {/* Login / Register / External */}
            {(view === "login" ||
              view === "register" ||
              view === "external") && (
              <div className="flex flex-col gap-5">
                <div className="flex border border-border overflow-hidden">
                  {TAB_ITEMS.filter((item) => item.show).map((item) => (
                    <button
                      key={item.id}
                      onClick={() => switchView(item.id)}
                      className={`flex-1 py-2.5 text-xs font-bold uppercase tracking-widest transition-colors ${view === item.id ? "bg-accent-brand text-background" : "text-muted-foreground hover:text-foreground hover:bg-muted"}`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-col gap-1">
                  <h1 className="text-xl font-bold">
                    {view === "login"
                      ? t("auth.loginTitle")
                      : view === "register"
                        ? t("auth.registerTitle")
                        : t("auth.loginWithExternal")}
                  </h1>
                  <p className="text-xs text-muted-foreground">
                    {view === "login"
                      ? t("auth.loginSubtitle", "")
                      : view === "register"
                        ? t("auth.registerSubtitle", "")
                        : t("auth.loginWithExternalDesc")}
                  </p>
                </div>

                {view !== "register" && (
                  <RestoringSignIn
                    onBack={() =>
                      void getLoginMethods().then((methods) =>
                        setAuthMethods(methods),
                      )
                    }
                  />
                )}

                {view === "external" && (
                  <div className="flex flex-col gap-4">
                    {rememberAllowed && (
                      <div className="flex items-center gap-2">
                        <Checkbox
                          id="rememberSSO"
                          checked={rememberMe}
                          onCheckedChange={(v) => setRememberMe(v === true)}
                        />
                        <label
                          htmlFor="rememberSSO"
                          className="text-xs text-muted-foreground cursor-pointer"
                        >
                          {t("auth.rememberMe")}
                        </label>
                      </div>
                    )}

                    <div className="flex flex-col gap-3">
                      {externalMethods.map((method) =>
                        renderLoginMethod(method),
                      )}
                      {inlineMethods.map((method) => renderLoginMethod(method))}
                    </div>
                  </div>
                )}

                {view === "login" && (
                  <form onSubmit={handleLogin} className="flex flex-col gap-4">
                    <Field label={t("common.username")} htmlFor="login-user">
                      <div className="relative">
                        <User className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
                        <Input
                          id="login-user"
                          autoCapitalize="none"
                          value={username}
                          onChange={(e) => setUsername(e.target.value)}
                          placeholder={t("placeholders.username")}
                          className="pl-8"
                          disabled={loading}
                          autoFocus
                        />
                      </div>
                    </Field>
                    <Field label={t("common.password")} htmlFor="login-pass">
                      <PasswordInput
                        id="login-pass"
                        value={password}
                        onChange={setPassword}
                        disabled={loading}
                      />
                    </Field>
                    <div className="flex items-center justify-between">
                      {rememberAllowed ? (
                        <div className="flex items-center gap-2">
                          <Checkbox
                            id="rememberMe"
                            checked={rememberMe}
                            onCheckedChange={(v) => setRememberMe(v === true)}
                            disabled={loading}
                          />
                          <label
                            htmlFor="rememberMe"
                            className="text-xs text-muted-foreground cursor-pointer"
                          >
                            {t("auth.rememberMe")}
                          </label>
                        </div>
                      ) : (
                        <span />
                      )}
                      {passwordResetAllowed && (
                        <button
                          type="button"
                          onClick={() => switchView("reset")}
                          className="text-xs text-muted-foreground hover:text-accent-brand transition-colors"
                        >
                          {t("auth.forgotPassword")}
                        </button>
                      )}
                    </div>
                    <Button
                      type="submit"
                      className="w-full bg-accent-brand hover:bg-accent-brand/90 text-background font-bold h-10"
                      disabled={loading}
                    >
                      {loading ? (
                        t("common.loading")
                      ) : (
                        <span className="flex items-center gap-2">
                          <KeyRound className="size-4" />
                          {t("common.login")}
                        </span>
                      )}
                    </Button>
                    {inlineMethods.map((method) => renderLoginMethod(method))}
                  </form>
                )}

                {view === "register" && (
                  <form
                    onSubmit={handleRegister}
                    className="flex flex-col gap-4"
                  >
                    {inviteToken && (
                      <p className="text-sm text-muted-foreground">
                        {t("auth.inviteIntro")}
                      </p>
                    )}
                    <Field label={t("common.username")} htmlFor="reg-user">
                      <div className="relative">
                        <User className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
                        <Input
                          id="reg-user"
                          autoCapitalize="none"
                          value={username}
                          onChange={(e) => setUsername(e.target.value)}
                          placeholder={t("placeholders.newUsername")}
                          className="pl-8"
                          disabled={loading}
                          autoFocus
                        />
                      </div>
                    </Field>
                    <Field label={t("common.password")} htmlFor="reg-pass">
                      <PasswordInput
                        id="reg-pass"
                        value={password}
                        onChange={setPassword}
                        placeholder={t("auth.minChars", { min: 6 })}
                        disabled={loading}
                      />
                    </Field>
                    <Field
                      label={t("common.confirmPassword")}
                      htmlFor="reg-confirm"
                    >
                      <PasswordInput
                        id="reg-confirm"
                        value={confirmPassword}
                        onChange={setConfirmPassword}
                        disabled={loading}
                      />
                    </Field>
                    <Button
                      type="submit"
                      className="w-full bg-accent-brand hover:bg-accent-brand/90 text-background font-bold h-10"
                      disabled={loading}
                    >
                      {loading ? (
                        t("common.loading")
                      ) : (
                        <span className="flex items-center gap-2">
                          <Shield className="size-4" />
                          {t("auth.signUp")}
                        </span>
                      )}
                    </Button>
                  </form>
                )}

                <Separator />
                <p className="text-center text-xs text-muted-foreground">
                  {view === "login" && registrationAllowed ? (
                    <>
                      {t("auth.noAccount", "Don't have an account?")}{" "}
                      <button
                        onClick={() => switchView("register")}
                        className="text-accent-brand hover:text-accent-brand/70 font-bold transition-colors"
                      >
                        {t("common.register")}
                      </button>
                    </>
                  ) : view === "register" &&
                    passwordLoginAllowed &&
                    !firstUser ? (
                    <>
                      {t("auth.hasAccount", "Already have an account?")}{" "}
                      <button
                        onClick={() => switchView("login")}
                        className="text-accent-brand hover:text-accent-brand/70 font-bold transition-colors"
                      >
                        {t("common.login")}
                      </button>
                    </>
                  ) : null}
                </p>
                <LanguageRow
                  label={t("common.language")}
                  value={language}
                  onChange={handleLanguageChange}
                  className="pt-1"
                />
                <div className="flex justify-center">
                  <ReportLink label={t("diagnostics.troubleSigningIn")} />
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
