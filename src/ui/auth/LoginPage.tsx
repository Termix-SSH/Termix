import { saveLocal } from "@/lib/local-storage";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { Pane } from "@/components/pane";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { Toaster } from "@/components/sonner";
import { isElectron } from "@/lib/electron";
import { isInElectronWebView } from "@/lib/embedded-frame";
import {
  loginUser,
  registerUser,
  requestTrustedProxyLogin,
} from "@/api/auth-api";
import { acceptUserInvite, checkUserInvite } from "@/api/user-lifecycle-api";
import {
  submitLoginMethod,
  verifySecondFactor,
  type LoginResponse,
  type SecondFactorRef,
} from "@/api/auth-methods-api";
import { useLoginMethods } from "@/registry/auth-registry";
import {
  finishLogin,
  handOffLogin,
  type FinishHandlers,
  type SignedIn,
} from "./finish-login";
import { KeepFocus } from "./KeepFocus";
import { loginErrorText } from "./login-errors";
import { LoginFrame } from "./LoginFrame";
import { MethodList, type MethodActions } from "./MethodList";
import { splitMethods } from "@/auth/split-methods";
import { PasswordForm } from "./PasswordForm";
import { RememberRow } from "./login-fields";
import { RegisterForm } from "./RegisterForm";
import { ResetPassword } from "./ResetPassword";
import { RestoringSignIn } from "./RestoringSignIn";
import { SecondFactorStep } from "./SecondFactorStep";
import { markFirstRun, storeAuth, takeSessionEnded } from "@/lib/stored-login";
import { startRedirectLogin } from "./redirect-login";
import {
  finishUrlLogin,
  parseSecondFactorIds,
  readUrlLogin,
} from "./url-login";
import { useDesktopSession } from "./use-desktop-session";
import { useLoginFacts } from "./use-login-facts";
import { useServerCheck } from "./use-server-check";
import { useNewerBuild } from "./version-check";
import {
  HandedOffPanel,
  LocalDesktopPanel,
  LoginChecking,
  ServerDownPanel,
  ServerFailurePanel,
  UpdatedPanel,
} from "./StatusPanels";
import { lazyPart } from "@/lib/lazy-part";
import {
  removeSilentSigninFromSearch,
  shouldTriggerSilentSignin,
} from "./silent-signin";

type View =
  "login" | "register" | "reset" | "second-factor" | "external" | "restore";

// Only a new server shows it.
const RestoreBackup = lazyPart(() =>
  import("@/first-run/RestoreBackup").then((m) => m.RestoreBackup),
);

export interface LoginPageProps {
  onLogin: (username: string, userId?: string, isAdmin?: boolean) => void;
}

function readRememberMe(): boolean {
  try {
    return localStorage.getItem("rememberMe") === "true";
  } catch {
    return false;
  }
}

/** The login page: every way in, on one small centered form. */
export function LoginPage({ onLogin }: LoginPageProps) {
  const { t } = useTranslation();
  const localDesktop = isElectron() && !isInElectronWebView();
  const [view, setView] = useState<View>("login");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [username, setUsername] = useState("");
  const [rememberMe, setRememberMe] = useState(readRememberMe);
  const [pendingToken, setPendingToken] = useState("");
  const [askedFactors, setAskedFactors] = useState<SecondFactorRef[]>([]);
  const [handedOff, setHandedOff] = useState(false);
  const [sessionEnded] = useState(takeSessionEnded);
  const [inviteToken, setInviteToken] = useState(() =>
    new URLSearchParams(window.location.search).get("invite"),
  );

  const signedIn = useCallback(
    (user: SignedIn) => onLogin(user.username, user.userId, user.isAdmin),
    [onLogin],
  );
  const desktop = useDesktopSession(localDesktop, signedIn);
  const server = useServerCheck(!localDesktop);
  const { facts, reloadMethods, retryPlugins } = useLoginFacts(!localDesktop);
  const newer = useNewerBuild();
  const methodUis = useLoginMethods();
  const methods = splitMethods(
    facts.methods,
    methodUis.filter((ui) => ui.placement === "inline").map((ui) => ui.id),
  );
  const firstUser = server.setupRequired;
  const remember = facts.rememberAllowed && rememberMe;

  const showError = useCallback(
    (err: unknown, fallbackKey: string) =>
      setError(loginErrorText(err, t, fallbackKey)),
    [t],
  );

  const handlersRef = useRef<FinishHandlers>(null!);
  handlersRef.current = {
    secondFactor: (tempToken, factors = []) => {
      setPendingToken(tempToken);
      setAskedFactors(factors);
      setError(null);
      setBusy(false);
      setView("second-factor");
    },
    handedOff: () => setHandedOff(true),
    signedIn,
  };
  const handlers: FinishHandlers = {
    secondFactor: (...args) => handlersRef.current.secondFactor(...args),
    handedOff: () => handlersRef.current.handedOff(),
    signedIn: (user) => handlersRef.current.signedIn(user),
  };

  useEffect(() => {
    saveLocal("rememberMe", String(rememberMe));
  }, [rememberMe]);

  useEffect(() => {
    if (firstUser || inviteToken) setView("register");
  }, [firstUser, inviteToken]);

  useEffect(() => {
    if (!facts.methodsLoaded || view !== "login") return;
    if (!facts.passwordLoginAllowed && methods.external.length > 0)
      setView("external");
  }, [
    facts.methodsLoaded,
    facts.passwordLoginAllowed,
    methods.external.length,
    view,
  ]);

  // Only once: the token comes from the link.
  useEffect(() => {
    if (!inviteToken) return;
    checkUserInvite(inviteToken)
      .then((result) => {
        if (result.valid) return;
        setError(t("auth.inviteInvalid"));
        setInviteToken(null);
        setView((current) => (current === "register" ? "login" : current));
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only once, the token comes from the link
  }, []);

  // A proxy in front (Authelia, Cloudflare Access) may vouch for the person.
  const proxyTried = useRef(false);
  useEffect(() => {
    if (proxyTried.current || isElectron()) return;
    proxyTried.current = true;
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

  // What a redirect login left in the address.
  const urlRead = useRef(false);
  useEffect(() => {
    if (urlRead.current) return;
    urlRead.current = true;
    const result = readUrlLogin();
    if (result.kind === "second-factor") {
      handlers.secondFactor(result.tempToken, result.factors);
    } else if (result.kind === "error") {
      setError(
        result.key
          ? t(result.key)
          : `${t("errors.externalAuthFailed")}: ${result.code}`,
      );
    } else if (result.kind === "success") {
      finishUrlLogin(result.token, handlers).catch(() =>
        setError(t("errors.failedUserInfo")),
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reads the address once
  }, []);

  // The desktop window that holds this page answers a system browser login.
  useEffect(() => {
    if (!isInElectronWebView()) return;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || typeof data !== "object") return;
      if (data.type !== "OIDC_SYSTEM_BROWSER_AUTH_RESULT" || data.success)
        return;
      setBusy(false);
      if (data.secondFactor) {
        handlersRef.current.secondFactor(
          typeof data.tempToken === "string" ? data.tempToken : "",
          parseSecondFactorIds(
            typeof data.factors === "string" ? data.factors : null,
          ),
        );
        return;
      }
      setError(
        typeof data.error === "string" && data.error
          ? data.error
          : t("errors.failedExternalLogin"),
      );
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [t]);

  async function run(work: () => Promise<void>, fallbackKey: string) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      showError(err, fallbackKey);
    } finally {
      setBusy(false);
    }
  }

  const startRedirect = useCallback(
    async (methodId: string, instanceId?: string) => {
      setBusy(true);
      setError(null);
      try {
        await startRedirectLogin(methodId, instanceId, remember, handlers, {
          badUrl: t("errors.invalidAuthUrl"),
          failed: t("errors.failedExternalLogin"),
        });
      } catch (err) {
        showError(err, "errors.failedExternalLogin");
        setBusy(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- handlers reach the latest ones through a ref
    [remember, t, showError],
  );

  // A login method may start by itself (silent sign in), or ?silentSignin asks.
  const silentTried = useRef(false);
  useEffect(() => {
    if (!facts.methodsLoaded || silentTried.current) return;
    const redirects = methods.external.filter((m) => m.kind === "redirect");
    const autoStart = redirects
      .flatMap((method) =>
        method.instances
          .filter((instance) => instance.autoStart)
          .map((instance) => ({ method, instance })),
      )
      .at(0);
    const asked = shouldTriggerSilentSignin(window.location.search);
    if (!asked && !autoStart) return;
    silentTried.current = true;
    if (asked) {
      const search = removeSilentSigninFromSearch(window.location.search);
      window.history.replaceState(
        {},
        document.title,
        `${window.location.pathname}${search}${window.location.hash}`,
      );
    }
    const first = redirects.find((m) => m.instances.length > 0);
    const target =
      autoStart ??
      (first ? { method: first, instance: first.instances[0] } : null);
    if (target && !isElectron()) {
      void startRedirect(target.method.id, target.instance.id);
    } else if (asked) {
      setNotice(t("errors.silentSigninExternalUnavailable"));
    }
  }, [facts.methodsLoaded, methods.external, startRedirect, t]);

  const signIn = (password: string) => {
    const name = username.trim();
    if (!name) {
      setError(t("errors.requiredField"));
      return;
    }
    void run(async () => {
      const res = await loginUser(name, password, remember);
      await finishLogin(res, "auth_component", handlers, name);
    }, "errors.loginFailed");
  };

  const register = (password: string) => {
    const name = username.trim();
    void run(async () => {
      if (inviteToken) {
        await acceptUserInvite(inviteToken, name, password);
        setInviteToken(null);
        window.history.replaceState(
          {},
          document.title,
          window.location.pathname,
        );
      } else {
        await registerUser(name, password);
      }
      markFirstRun();
      const res = await loginUser(name, password, remember);
      await finishLogin(res, "auth_component", handlers, name);
    }, "errors.loginFailed");
  };

  const actions: MethodActions = {
    submit: (methodId, body, instanceId) =>
      run(async () => {
        const res = await submitLoginMethod(
          methodId,
          { ...body, rememberMe: remember },
          instanceId,
        );
        await finishLogin(res, "method_auth_component", handlers);
      }, "errors.loginFailed"),
    startRedirect,
    complete: (response) =>
      finishLogin(
        response as unknown as LoginResponse,
        "method_auth_component",
        handlers,
      ),
    onError: showError,
  };

  const verify = (factorId: string, body: Record<string, unknown>) =>
    run(async () => {
      const res = await verifySecondFactor(factorId, {
        ...body,
        rememberMe: remember,
        ...(pendingToken ? { temp_token: pendingToken } : {}),
      });
      await finishLogin(
        res,
        "second_factor_auth_component",
        handlers,
        username,
      );
    }, "auth.errors.wrongCode");

  const go = (next: View) => {
    setError(null);
    setNotice(null);
    setPendingToken("");
    setView(next);
  };

  if (localDesktop) {
    if (desktop.phase === "failed" && desktop.failure)
      return <ServerFailurePanel failure={desktop.failure} />;
    if (desktop.phase === "waiting") return <LoginChecking />;
    return (
      <LocalDesktopPanel
        signedOut={desktop.phase === "signed-out"}
        onContinue={desktop.continueLocal}
      />
    );
  }
  if (handedOff) return <HandedOffPanel />;
  if (newer) return <UpdatedPanel />;
  if (server.state === "checking") return <LoginChecking />;
  if (server.state !== "ready") return <ServerDownPanel state={server.state} />;

  const rememberControl = facts.rememberAllowed
    ? { checked: rememberMe, onChange: setRememberMe }
    : null;
  const canRegister =
    !!inviteToken ||
    firstUser ||
    (facts.passwordLoginAllowed && facts.registrationAllowed);

  let title: string;
  let description: string | undefined;
  let body: ReactNode;
  if (view === "second-factor") {
    title = t("auth.twoFactorAuth");
    description = t("auth.secondFactorText");
    body = (
      <SecondFactorStep
        asked={askedFactors}
        known={facts.publicFactors}
        pendingToken={pendingToken}
        rememberMe={remember}
        busy={busy}
        pluginsLoading={facts.pluginsLoading}
        verify={verify}
        onRetryPlugins={() => void retryPlugins().catch(() => {})}
        onCancel={() => go("login")}
        onError={showError}
      />
    );
  } else if (view === "reset") {
    title = t("auth.forgotPassword");
    body = (
      <ResetPassword
        username={username}
        onUsername={setUsername}
        onError={showError}
        onBack={() => go("login")}
        onDone={() => {
          go("login");
          setNotice(t("messages.passwordResetSuccess"));
        }}
      />
    );
  } else if (view === "restore") {
    return (
      <LoginFrame title={t("firstRun.restore")} message={facts.signInMessage}>
        <RestoreBackup onBack={() => go("register")} />
      </LoginFrame>
    );
  } else if (view === "register") {
    title = t(
      firstUser
        ? "auth.firstAdmin.title"
        : inviteToken
          ? "auth.invite.title"
          : "auth.registerTitle",
    );
    description = firstUser
      ? t("auth.firstAdmin.text")
      : inviteToken
        ? t("auth.inviteIntro")
        : undefined;
    body = (
      <RegisterForm
        username={username}
        onUsername={setUsername}
        busy={busy}
        submitLabel={t(firstUser ? "auth.firstAdmin.create" : "auth.signUp")}
        onSubmit={register}
      />
    );
  } else {
    const external = view === "external";
    title = t(external ? "auth.loginWithExternal" : "auth.loginTitle");
    description = external ? t("auth.loginWithExternalDesc") : undefined;
    body = (
      <div className="flex flex-col gap-3">
        <RestoringSignIn onBack={reloadMethods} />
        {!external && (
          <PasswordForm
            username={username}
            onUsername={setUsername}
            remember={rememberControl}
            busy={busy}
            onForgot={facts.passwordResetAllowed ? () => go("reset") : null}
            onSubmit={signIn}
          >
            <MethodList
              methods={methods.inline}
              view="password"
              busy={busy}
              username={username}
              rememberMe={remember}
              actions={actions}
            />
          </PasswordForm>
        )}
        {external && rememberControl && (
          <RememberRow
            id="external-remember"
            checked={rememberMe}
            onChange={setRememberMe}
            disabled={busy}
          />
        )}
        {methods.external.length > 0 && (
          <Pane
            edge={external ? "none" : "top"}
            className={cn("flex flex-col gap-3", !external && "pt-3")}
          >
            <MethodList
              methods={methods.external}
              view="external"
              busy={busy}
              username={username}
              rememberMe={remember}
              actions={actions}
            />
            {external && (
              <MethodList
                methods={methods.inline}
                view="external"
                busy={busy}
                username={username}
                rememberMe={remember}
                actions={actions}
              />
            )}
          </Pane>
        )}
      </div>
    );
  }

  const switchLine =
    view === "login" && canRegister && !firstUser ? (
      <SwitchLine
        text={t("auth.noAccount")}
        action={t("auth.signUp")}
        onClick={() => go("register")}
      />
    ) : view === "register" && !firstUser && facts.passwordLoginAllowed ? (
      <SwitchLine
        text={t("auth.hasAccount")}
        action={t("auth.pluginLogin.signIn")}
        onClick={() => go("login")}
      />
    ) : view === "register" && firstUser ? (
      <SwitchLine
        text={t("auth.firstAdmin.haveBackup")}
        action={t("auth.firstAdmin.restore")}
        onClick={() => go("restore")}
      />
    ) : null;

  return (
    <LoginFrame
      title={title}
      description={description}
      message={facts.signInMessage}
    >
      <LoginToasts sessionEnded={sessionEnded} notice={notice} error={error} />
      <KeepFocus busy={busy}>{body}</KeepFocus>
      {switchLine}
    </LoginFrame>
  );
}

const ERROR_TOAST = "login-error";
const ENDED_TOAST = "session-ended";

/**
 * What used to sit as text above the form shows as toasts: the session that
 * ended, a notice like a reset password, and the last error.
 */
function LoginToasts({
  sessionEnded,
  notice,
  error,
}: {
  sessionEnded: boolean;
  notice: string | null;
  error: string | null;
}) {
  const { t } = useTranslation();
  useEffect(() => {
    if (sessionEnded) {
      toast.info(t("errors.sessionExpiredLogin"), { id: ENDED_TOAST });
    }
  }, [sessionEnded, t]);
  useEffect(() => {
    if (notice) toast.success(notice, { id: "login-notice" });
  }, [notice]);
  useEffect(() => {
    if (!error) {
      toast.dismiss(ERROR_TOAST);
      return;
    }
    toast.dismiss(ENDED_TOAST);
    toast.error(error, { id: ERROR_TOAST });
  }, [error]);
  return null;
}

function SwitchLine({
  text,
  action,
  onClick,
}: {
  text: string;
  action: string;
  onClick: () => void;
}) {
  return (
    <p className="flex items-center justify-center gap-1 text-normal text-fg-dim">
      {text}
      <Button variant="link" onClick={onClick}>
        {action}
      </Button>
    </p>
  );
}

/** The login page with its own toasts; the signed-in app has its own. */
export default function LoginPageWithToasts(props: LoginPageProps) {
  return (
    <>
      <Toaster />
      <LoginPage {...props} />
    </>
  );
}
