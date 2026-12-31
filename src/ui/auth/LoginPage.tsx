import { saveLocal } from "@/lib/local-storage";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { Toaster } from "@/components/sonner";
import { isElectron } from "@/lib/electron";
import { isInElectronWebView } from "@/lib/embedded-frame";
import { loginUser, registerUser } from "@/api/auth-api";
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
  type FinishHandlers,
  type SignedIn,
} from "./finish-login";
import { KeepFocus } from "./KeepFocus";
import { loginErrorText, redirectErrorText } from "./login-errors";
import { LoginFrame } from "./LoginFrame";
import { LoginToasts } from "./LoginToasts";
import { loginHeading, type LoginView } from "./login-view";
import type { MethodActions } from "./MethodList";
import { splitMethods } from "@/auth/split-methods";
import { RegisterForm } from "./RegisterForm";
import { SecondFactorStep } from "./SecondFactorStep";
import { SignInForm } from "./SignInForm";
import { markFirstRun, takeSessionEnded } from "@/lib/stored-login";
import { startRedirectLogin } from "./redirect-login";
import { useDesktopSession } from "./use-desktop-session";
import { useLoginFacts } from "./use-login-facts";
import { useProxyLogin, useReturnedLogin } from "./use-returned-login";
import { useServerCheck } from "./use-server-check";
import { useSilentSignin } from "./use-silent-signin";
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

const ResetPassword = lazyPart(() =>
  import("./ResetPassword").then((m) => m.ResetPassword),
);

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

/** The desktop app's own server signs in by itself, so it never has a form. */
export function LoginPage(props: LoginPageProps) {
  return isElectron() && !isInElectronWebView() ? (
    <LocalDesktopLogin {...props} />
  ) : (
    <ServerLogin {...props} />
  );
}

function useSignedIn(onLogin: LoginPageProps["onLogin"]) {
  return useCallback(
    (user: SignedIn) => onLogin(user.username, user.userId, user.isAdmin),
    [onLogin],
  );
}

function LocalDesktopLogin({ onLogin }: LoginPageProps) {
  const desktop = useDesktopSession(useSignedIn(onLogin));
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

/** Every way in to a server, on one small centered form. */
function ServerLogin({ onLogin }: LoginPageProps) {
  const { t } = useTranslation();
  const [view, setView] = useState<LoginView>("login");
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

  const signedIn = useSignedIn(onLogin);
  const server = useServerCheck();
  const { facts, reloadMethods, retryPlugins } = useLoginFacts();
  const newer = useNewerBuild();
  const methodUis = useLoginMethods();
  const methods = splitMethods(
    facts.methods,
    methodUis.filter((ui) => ui.placement === "inline").map((ui) => ui.id),
  );
  const firstUser = server.setupRequired;
  const remember = facts.rememberAllowed && rememberMe;

  const showError = useCallback(
    (err: unknown, fallbackKey: string, wrongKey?: string) =>
      setError(loginErrorText(err, t, fallbackKey, wrongKey)),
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

  useProxyLogin(signedIn);
  useReturnedLogin(handlers, handlersRef, setError, setBusy);

  async function run(
    work: () => Promise<void>,
    fallbackKey: string,
    wrongKey?: string,
  ) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      showError(err, fallbackKey, wrongKey);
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
          failed: (reason) => redirectErrorText(reason, t),
        });
      } catch (err) {
        showError(err, "errors.failedExternalLogin");
        setBusy(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- handlers reach the latest ones through a ref
    [remember, t, showError],
  );

  const nothingToStart = useCallback(
    () => setNotice(t("errors.silentSigninExternalUnavailable")),
    [t],
  );
  useSilentSignin(
    facts.methodsLoaded,
    methods.external,
    startRedirect,
    nothingToStart,
  );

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
    run(
      async () => {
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
      },
      "errors.loginFailed",
      "auth.errors.wrongCode",
    );

  const go = (next: LoginView) => {
    setError(null);
    setNotice(null);
    setPendingToken("");
    setView(next);
  };

  if (handedOff) return <HandedOffPanel />;
  if (newer) return <UpdatedPanel />;
  if (server.state === "checking") return <LoginChecking />;
  if (server.state !== "ready") return <ServerDownPanel state={server.state} />;

  if (view === "restore") {
    return (
      <LoginFrame title={t("firstRun.restore")} message={facts.signInMessage}>
        <RestoreBackup onBack={() => go("register")} />
      </LoginFrame>
    );
  }

  const form = () => {
    if (view === "second-factor")
      return (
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
    if (view === "reset")
      return (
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
    if (view === "register")
      return (
        <RegisterForm
          username={username}
          onUsername={setUsername}
          busy={busy}
          submitLabel={t(firstUser ? "auth.firstAdmin.create" : "auth.signUp")}
          onSubmit={register}
        />
      );
    return (
      <SignInForm
        external={view === "external"}
        username={username}
        onUsername={setUsername}
        rememberMe={rememberMe}
        onRememberMe={setRememberMe}
        rememberAllowed={facts.rememberAllowed}
        busy={busy}
        methods={methods}
        actions={actions}
        onForgot={facts.passwordResetAllowed ? () => go("reset") : null}
        onSubmit={signIn}
        onMethodsBack={reloadMethods}
      />
    );
  };

  const heading = loginHeading(view, { firstUser, invited: !!inviteToken });
  return (
    <LoginFrame
      title={t(heading.title)}
      description={heading.description && t(heading.description)}
      message={facts.signInMessage}
    >
      <LoginToasts sessionEnded={sessionEnded} notice={notice} error={error} />
      <KeepFocus busy={busy}>{form()}</KeepFocus>
      <SwitchLine
        view={view}
        firstUser={firstUser}
        passwordLogin={facts.passwordLoginAllowed}
        canRegister={
          !!inviteToken ||
          (facts.passwordLoginAllowed && facts.registrationAllowed)
        }
        go={go}
      />
    </LoginFrame>
  );
}

/** The line under the form that goes to the other one, when there is one. */
function SwitchLine({
  view,
  firstUser,
  passwordLogin,
  canRegister,
  go,
}: {
  view: LoginView;
  firstUser: boolean;
  passwordLogin: boolean;
  canRegister: boolean;
  go: (view: LoginView) => void;
}) {
  const { t } = useTranslation();
  const line = (text: string, action: string, next: LoginView) => (
    <p className="flex items-center justify-center gap-1 text-normal text-fg-dim">
      {t(text)}
      <Button variant="link" onClick={() => go(next)}>
        {t(action)}
      </Button>
    </p>
  );
  if (view === "register") {
    if (firstUser)
      return line(
        "auth.firstAdmin.haveBackup",
        "auth.firstAdmin.restore",
        "restore",
      );
    return passwordLogin
      ? line("auth.hasAccount", "auth.pluginLogin.signIn", "login")
      : null;
  }
  return view === "login" && canRegister && !firstUser
    ? line("auth.noAccount", "auth.signUp", "register")
    : null;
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
