import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { isElectron } from "@/lib/electron";
import { isEmbeddedAuthFrame } from "@/lib/embedded-frame";
import { rememberViewLink } from "@/lib/view-link-resume";
import { appReadyPromise } from "@/api/client";
import { getCurrentToken, getUserInfo, logoutUser } from "@/api/auth-api";
import { IdleSignOut } from "@/auth/IdleSignOut";
import { LoadingState } from "@/components/loading-state";
import { Pane } from "@/components/pane";
import { Toaster } from "@/components/sonner";
import { Spinner } from "@/components/spinner";
import { ReportLink } from "@/diagnostics/ReportLink";
import { UiPreferencesProvider } from "@/contexts/UiPreferencesContext";
import { ServerStatusProvider } from "@/lib/ServerStatusContext";
import { fetchGuestViews, startPluginRuntime } from "@/plugin-host/loader";
import { ForeignViewHost } from "@/plugin-host/frames/foreign-views";
import { DataWatchHost } from "@/plugin-host/frames/data-watches";
import { FrameStateSync } from "@/plugin-host/frames/FrameStateSync";
import { PluginViewPlaceholder } from "@/plugin-host/PluginViewPlaceholder";
import { useHostList } from "@/shell/controller/use-hosts";
import {
  appViewFor,
  standaloneViewFor,
  useTabTypes,
} from "@/shell/tab-registry";
import { holdAppViewLink } from "@/shell/controller/use-app-view-link";

function FullscreenApp() {
  const searchParams = new URLSearchParams(window.location.search);
  const view = searchParams.get("view");
  const hostId = searchParams.get("hostId");

  switch (view) {
    default: {
      const def = view ? standaloneViewFor(view) : undefined;
      if (!def?.standalone) {
        return view ? <PluginViewPlaceholder kind="tab" viewId={view} /> : null;
      }
      const Standalone = def.standalone;
      return (
        <Standalone
          hostId={hostId || undefined}
          view={view!}
          params={searchParams}
        />
      );
    }
  }
}

/**
 * Framed plugin views get the hosts, theme and the rest from FrameStateSync,
 * which the shell mounts. A full-screen window has no shell, so it loads the
 * hosts and mounts it here.
 */
function StandaloneFrameState() {
  useHostList();
  return <FrameStateSync />;
}

/**
 * A signed-out browser gets the normal login for a full-screen link and comes
 * back to it afterwards. The desktop app and the embedded sign-in frames
 * hand a login to their own shell, so they keep the bare view.
 */
function signsInForViewLink(): boolean {
  return !isElectron() && !isEmbeddedAuthFrame();
}

function FullscreenAppGate({ renderApp }: { renderApp: () => ReactNode }) {
  const { t } = useTranslation();
  const [ready, setReady] = useState(false);
  const [authFailed, setAuthFailed] = useState(false);
  // A plugin in a frame registers its tabs once its frame has started.
  useTabTypes();
  const [link] = useState(() => new URLSearchParams(window.location.search));
  const view = link.get("view") ?? "";
  // A tab that claims the view with appViews opens in the app instead. Once
  // chosen, the app stays, even if the plugin goes away meanwhile.
  const [appTab, setAppTab] = useState<string | null>(null);
  const claimed =
    ready && signsInForViewLink() ? appViewFor(view)?.id : undefined;
  if (claimed && appTab === null) setAppTab(claimed);

  useEffect(() => {
    if (appTab === null) return;
    const params = new URLSearchParams(link);
    params.delete("view");
    holdAppViewLink(appTab, view, Object.fromEntries(params));
    window.history.replaceState({}, document.title, window.location.pathname);
  }, [appTab, link, view]);

  useEffect(() => {
    let cancelled = false;

    appReadyPromise
      .then(() => getUserInfo())
      .then(async () => {
        if (isElectron()) {
          try {
            const token = await getCurrentToken();
            if (token) localStorage.setItem("jwt", token);
          } catch {
            // WebSocket connections can still fall back to cookie auth.
          }
        }
        // Plugin views (metrics, Docker, remote desktop) register their
        // full-screen component when their plugin starts.
        await startPluginRuntime().catch(() => {});
        if (!cancelled) setReady(true);
      })
      .catch(() => {
        if (cancelled) return;
        if (signsInForViewLink()) {
          rememberViewLink();
          window.history.replaceState(
            {},
            document.title,
            window.location.pathname,
          );
        }
        setAuthFailed(true);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  if (authFailed) {
    return signsInForViewLink() ? renderApp() : <FullscreenApp />;
  }

  if (appTab !== null) return renderApp();

  if (!ready) {
    return (
      <Pane className="fixed inset-0 flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <Spinner decorative />
          <p className="text-normal text-fg-dim">{t("common.loading")}</p>
          <ReportLink label={t("diagnostics.slowBoot")} afterMs={20_000} />
        </div>
      </Pane>
    );
  }

  return (
    <ServerStatusProvider isAuthenticated>
      <StandaloneFrameState />
      <FullscreenApp />
      <Toaster />
      <IdleSignOut
        onSignOut={() =>
          void logoutUser()
            .catch(() => {})
            .then(() => window.location.reload())
        }
      />
    </ServerStatusProvider>
  );
}

/** Longer than a frame gets to start, so a slow one still shows. */
const GUEST_VIEW_WAIT_MS = 25_000;

/**
 * An anonymous guest link (a shared session). The view comes
 * from a guest plugin's standalone tab view, so the guest-capable plugins
 * load first, without a session.
 */
function GuestView({ view }: { view: string }) {
  const [ready, setReady] = useState(false);
  const [gaveUp, setGaveUp] = useState(false);
  // A plugin in a frame registers its view once its frame has started.
  useTabTypes();
  useEffect(() => {
    startPluginRuntime({ guest: true })
      .catch(() => {})
      .finally(() => setReady(true));
    const timer = setTimeout(() => setGaveUp(true), GUEST_VIEW_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  const def = ready ? standaloneViewFor(view) : undefined;
  if (!def?.standalone) {
    return gaveUp ? (
      <PluginViewPlaceholder kind="tab" viewId={view} />
    ) : (
      <LoadingState className="h-screen" />
    );
  }
  const Standalone = def.standalone;
  return (
    <>
      <Standalone
        view={view}
        params={new URLSearchParams(window.location.search)}
      />
      {/* A guest view in a frame draws other plugins' parts, like a shared
          terminal or desktop, through these. The signed-in shell mounts
          them with FrameStateSync. */}
      <ForeignViewHost />
      <DataWatchHost />
      <Toaster />
    </>
  );
}

/**
 * Picks between a guest link and a signed-in full-screen view. Guests never
 * have a JWT or cookie to verify, so a guest view skips FullscreenAppGate.
 */
export default function ViewRouter({
  view,
  renderApp,
}: {
  view: string;
  renderApp: () => ReactNode;
}) {
  const [guestViews, setGuestViews] = useState<string[] | null>(null);
  useEffect(() => {
    void fetchGuestViews().then(setGuestViews);
  }, []);
  if (!guestViews) return null;
  if (guestViews.includes(view)) return <GuestView view={view} />;
  return (
    <UiPreferencesProvider>
      <FullscreenAppGate renderApp={renderApp} />
    </UiPreferencesProvider>
  );
}
