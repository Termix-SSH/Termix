/* eslint-disable react-refresh/only-export-components */
import "@/diagnostics/install-page";
import "@/lib/install-strict-csp";
import { addError } from "@/diagnostics/store";
import { prepareClientCacheVersion } from "@/lib/client-cache-version";
import {
  TitleBar,
  TITLE_BAR_OFFSET,
  useTitleBarOverlayColors,
} from "@/shell/TitleBar";
import {
  StrictMode,
  Suspense,
  lazy,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createRoot } from "react-dom/client";
import "./ui/index.css";
import { ThemeProvider } from "@/components/theme-provider";
import "./ui/i18n/i18n";
import { useDirection } from "@/i18n/direction";
import { Direction } from "radix-ui";
import { useTranslation } from "react-i18next";
import { isElectron } from "@/lib/electron";
import { captureAppReturn } from "@/lib/app-return";
import { captureAddHostLink } from "@/lib/add-host-link";
import { captureOpenLink } from "@/lib/open-link";
import { resumeViewLink } from "@/lib/view-link-resume";
import { getEmbeddedServerFailure } from "@/lib/embedded-server-status";
import {
  clearDesktopManualLogout,
  clearStoredAuth,
  getStoredAuth,
  markDesktopManualLogout,
  storeAuth,
} from "@/auth/session";
import { appReadyPromise } from "@/api/client";
import { getCurrentToken, getUserInfo, logoutUser } from "@/api/auth-api";
import {
  SECOND_FACTOR_SETUP,
  needsSecondFactorSetup,
} from "@/auth/second-factor-setup";
import { applyAccentColor, applyFontSize, applyUiFont } from "@/lib/theme";
import { installElectronWheelZoomGuard } from "@/lib/electron-wheel-zoom";
import type { FontSizeId, UiFontId } from "@/types/ui-types";
import type { UiPreferences } from "@/types/ui-preferences";
import { useServiceWorker } from "@/hooks/use-service-worker";
import { BrandingProvider } from "@/contexts/BrandingContext";
import { Spinner } from "@/components/spinner";
import { ReportLink } from "@/diagnostics/ReportLink";
import { diagnosticsRequested } from "@/diagnostics/open-diagnostics";
import { DiagnosticsHost } from "@/diagnostics/DiagnosticsHost";
import { enableShellEventStream } from "@/lib/user-events";

import { kit } from "@/components/kit-looks";
import { lazyPart } from "@/lib/lazy-part";
import { desktopBridge } from "@/lib/desktop-bridge";
enableShellEventStream();
captureAddHostLink();
captureOpenLink();

// Dev only: every part of the kit in each state (/?gallery).
const Gallery = import.meta.env.DEV
  ? lazy(() => import("@/gallery/Gallery"))
  : null;

// The login page loads none of these; each comes when it is needed.
const LoginPage = lazy(() => import("@/auth/LoginPage"));
// Loaded while the app loads, so it draws at once with no second suspend.
const SignedInApp = lazyPart(() =>
  import("@/boot/SignedInApp").then((m) => m.default),
);
const ViewRouter = lazy(() => import("@/boot/ViewRouter"));
const BootProgress = lazy(() =>
  import("@/shell/BootProgress").then((m) => ({ default: m.BootProgress })),
);
const SecondFactorSetup = lazy(() =>
  import("@/auth/SecondFactorSetup").then((m) => ({
    default: m.SecondFactorSetup,
  })),
);
const Toaster = lazy(() =>
  import("@/components/sonner").then((m) => ({ default: m.Toaster })),
);

type AppSession = typeof import("@/boot/app-session");
let loadedSession: AppSession | null = null;
const loadSession = () =>
  import("@/boot/app-session").then((session) => (loadedSession = session));

/**
 * Fetches the session and shell code side by side. A stored session starts
 * this while it is still being checked, so the code is there when it passes.
 */
function warmSignedInApp(): Promise<unknown> {
  return Promise.all([loadSession(), SignedInApp.preload()]);
}

type Phase = "verifying" | "login" | "loading" | "factor-setup" | "app";

type LogoutOptions = { manual?: boolean };

function errorStatus(err: unknown): number | undefined {
  const value = err as { status?: number; response?: { status?: number } };
  return value?.status ?? value?.response?.status;
}

/** In the desktop app WebSockets sign in with the token, not the cookie. */
async function keepDesktopToken(): Promise<void> {
  if (!isElectron()) return;
  try {
    const token = await getCurrentToken();
    if (token) localStorage.setItem("jwt", token);
  } catch {
    // WebSockets can still use the cookie.
  }
}

function LoadingScreen({ booting }: { booting: boolean }) {
  const { t } = useTranslation();
  return (
    <div
      className={`fixed inset-0 flex items-center justify-center ${kit.content}`}
      style={{ paddingTop: TITLE_BAR_OFFSET }}
    >
      <TitleBar />
      <div className="flex flex-col items-center gap-3">
        <Spinner decorative />
        <p className="text-normal text-fg-dim">{t("common.loading")}</p>
        {booting && (
          <Suspense fallback={null}>
            <BootProgress />
          </Suspense>
        )}
        <ReportLink label={t("diagnostics.slowBoot")} afterMs={20_000} />
      </div>
    </div>
  );
}

function App() {
  useTitleBarOverlayColors();
  const stored = getStoredAuth();
  // A sign in for the mobile app always shows the login form, so the app
  // gets its own fresh session.
  const [appReturn] = useState(captureAppReturn);
  const [phase, setPhase] = useState<Phase>(
    stored?.loggedIn && !appReturn ? "verifying" : "login",
  );
  const [username, setUsername] = useState(stored?.username ?? "");
  const [retries, setRetries] = useState(0);
  // Read before the shell shows, so it opens in its saved layout at once.
  const [preferences, setPreferences] = useState<UiPreferences | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Several 401s can land in one tick; only the first logs out.
  const loggingOutRef = useRef(false);

  useEffect(() => {
    const accent = localStorage.getItem("termix-accent");
    if (accent) applyAccentColor(accent);
    applyFontSize(
      (localStorage.getItem("termix-font-size") as FontSizeId | null) ?? "md",
    );
    applyUiFont(
      (localStorage.getItem("termix-ui-font") as UiFontId | null) ??
        "jetbrains-mono",
    );
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  /** Opens on two-step setup when a login rule requires it. */
  async function openApp(restriction?: string | null) {
    const setup =
      restriction === undefined
        ? await needsSecondFactorSetup()
        : restriction === SECOND_FACTOR_SETUP;
    setPhase(setup ? "factor-setup" : "app");
  }

  async function loadAndOpen(restriction?: string | null) {
    setPhase("loading");
    try {
      const [preferences] = await Promise.all([
        loadSession().then((session) => session.loadApp()),
        SignedInApp.preload(),
      ]);
      setPreferences(preferences);
    } catch (error) {
      // The login page shows why the local server stopped.
      if (loadedSession && error instanceof loadedSession.EmbeddedServerGone) {
        setPhase("login");
        return;
      }
      throw error;
    }
    await openApp(restriction);
  }

  // Checks a stored session before anything else loads.
  useEffect(() => {
    if (phase !== "verifying") return;
    void warmSignedInApp().catch(() => {});
    appReadyPromise
      .then(() => getUserInfo())
      .then(async (info) => {
        // The stored name can be an earlier account, after a switch or rename.
        if (info.username) {
          setUsername(info.username);
          storeAuth(info.username);
        }
        await keepDesktopToken();
        if (resumeViewLink()) return;
        await loadAndOpen(info.restriction ?? null);
      })
      .catch((err: unknown) => {
        // Only a real 401 or 403 means signed out. A server still starting
        // is retried; the desktop's own server always comes up in the end.
        const status = errorStatus(err);
        if (
          status === 401 ||
          status === 403 ||
          (!isElectron() && retries >= 5)
        ) {
          clearStoredAuth();
          setPhase("login");
          return;
        }
        void getEmbeddedServerFailure().then((failure) => {
          if (failure) {
            setPhase("login");
            return;
          }
          const delay = isElectron()
            ? Math.min(1000 * 2 ** retries, 10000)
            : 3000;
          timerRef.current = setTimeout(() => setRetries((c) => c + 1), delay);
        });
      });
    // loadAndOpen only sets state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, retries]);

  function handleLogin(name: string) {
    loggingOutRef.current = false;
    clearDesktopManualLogout();
    if (resumeViewLink()) {
      setPhase("loading");
      return;
    }
    setUsername(name);
    void loadAndOpen();
  }

  function handleLogout(options?: LogoutOptions) {
    if (loggingOutRef.current) return;
    loggingOutRef.current = true;
    // Ends the session on the server too. A login method may send the
    // browser on, such as to the identity provider's sign out page.
    if (options?.manual && !isElectron()) {
      void import("@/lib/browser-push")
        .then((push) => push.dropSubscription())
        .catch(() => {});
    }
    const serverLogout = options?.manual
      ? logoutUser()
          .then((result) => {
            const target = result?.redirectUrl;
            if (target && !isElectron() && /^https?:\/\//i.test(target)) {
              window.location.assign(target);
            }
          })
          .catch(() => {})
      : Promise.resolve();
    // The next user may see different plugins, so nothing the last one's
    // plugins registered survives.
    // Synchronous when signed in, so late work for this session stops now.
    if (loadedSession) loadedSession.endAppSession();
    else void loadSession().then((session) => session.endAppSession());
    clearStoredAuth();
    localStorage.removeItem("jwt");
    if (isElectron() && options?.manual) markDesktopManualLogout();
    if (isElectron()) {
      void serverLogout.finally(() => {
        desktopBridge()
          ?.clearSessionCookies?.()
          .catch(() => {});
      });
    } else {
      const secure = window.location.protocol === "https:" ? " Secure;" : "";
      document.cookie = `jwt=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;${secure} SameSite=Lax`;
    }
    setUsername("");
    setPhase("login");
    loggingOutRef.current = false;
  }

  if (phase === "verifying" || phase === "loading") {
    return <LoadingScreen booting={phase === "loading"} />;
  }

  return (
    <>
      <TitleBar />
      <div className="fixed inset-0" style={{ paddingTop: TITLE_BAR_OFFSET }}>
        <Suspense fallback={<LoadingScreen booting={false} />}>
          {phase === "login" && <LoginPage onLogin={handleLogin} />}
          {phase === "factor-setup" && (
            <SecondFactorSetup
              onDone={() => window.location.reload()}
              onLogout={() => handleLogout({ manual: true })}
            />
          )}
          {phase === "app" && (
            <SignedInApp
              username={username}
              preferences={preferences}
              onLogout={handleLogout}
            />
          )}
        </Suspense>
      </div>
    </>
  );
}

function RootApp() {
  useServiceWorker();
  const searchParams = new URLSearchParams(window.location.search);
  const view = searchParams.get("view");

  if (Gallery && searchParams.has("gallery")) {
    return (
      <Suspense fallback={null}>
        <Gallery />
        <Toaster position="bottom-right" />
      </Suspense>
    );
  }

  // Only the report: nothing else starts, so a broken plugin cannot get in
  // the way.
  if (diagnosticsRequested()) {
    return (
      <Suspense fallback={null}>
        <DiagnosticsHost />
        <Toaster position="bottom-right" />
      </Suspense>
    );
  }

  if (view !== null) {
    return (
      <Suspense fallback={null}>
        <ViewRouter view={view} renderApp={() => <App />} />
        <DiagnosticsHost />
      </Suspense>
    );
  }

  return (
    <>
      <App />
      <DiagnosticsHost />
    </>
  );
}

/** Menus, tabs and sliders take their arrow keys from the direction. */
function DirectionRoot({ children }: { children: ReactNode }) {
  return (
    <Direction.Provider dir={useDirection()}>{children}</Direction.Provider>
  );
}

installElectronWheelZoomGuard();

prepareClientCacheVersion().finally(() => {
  createRoot(document.getElementById("root")!, {
    onCaughtError: (error, info) => {
      addError({
        kind: "react",
        source: "page",
        message: error instanceof Error ? error.message : String(error),
        stack: [
          error instanceof Error ? error.stack : undefined,
          info.componentStack,
        ]
          .filter(Boolean)
          .join("\n"),
      });
      console.error(error, info.componentStack);
    },
  }).render(
    <StrictMode>
      <ThemeProvider defaultTheme="system" storageKey="vite-ui-theme">
        <BrandingProvider>
          <DirectionRoot>
            <RootApp />
          </DirectionRoot>
        </BrandingProvider>
      </ThemeProvider>
    </StrictMode>,
  );
});
