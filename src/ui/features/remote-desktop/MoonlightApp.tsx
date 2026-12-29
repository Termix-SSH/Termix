import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { logActivity, useHost, useTabs, useTranslation } from "@/app-api";
import { ConnectVerifyPrompt } from "@/auth/StepUpPrompt";
import { asksForFactor } from "@/auth/step-up";
import { Button } from "@/components/button";
import { ConnectionScreen } from "@/components/connection/ConnectionScreen";
import { ShieldIcon } from "@/components/icons";
import { Pane } from "@/components/pane";
import { isElectron } from "@/lib/electron";
import { remoteServerUrl as linkedServerUrl } from "@/plugin-host/desktop";
import { ConnectionLogProvider } from "@/components/connection/ConnectionLogContext";
import { useConnectionLog } from "@/components/connection/use-connection-log";
import type { RemoteApiError } from "./guacamole-api";
import { GuacamoleToolbar } from "./GuacamoleToolbar";
import {
  hostRemoteOptions,
  PLUGIN_ID,
  protocolLabel,
  type RemoteHostLogin,
} from "./host-remote";
import {
  launchMoonlight,
  moonlightErrorText,
  moonlightOrigin,
} from "./moonlight-api";
import {
  canPlayH264,
  keyboardLockRequest,
  STREAM_ALLOW,
  STREAM_SANDBOX,
} from "./moonlight-embed";
import { readToolbarValues } from "./toolbar-settings";
import { useSessionFullscreen } from "./use-session-fullscreen";

interface MoonlightAppProps {
  hostId?: string;
  tabId?: string;
  isVisible?: boolean;
  /** Opens the host editor from the connection screen. */
  onEditHost?: () => void;
}

export interface MoonlightAppHandle {
  disconnect: () => void;
  isConnected: () => boolean;
  /** The tab bar's refresh. */
  reconnect: () => void;
}

type Session =
  | { status: "connecting" }
  | {
      status: "failed";
      message: string;
      /** Where to ask for access, when a connect policy said no. */
      requestTab?: string | null;
      verify?: boolean;
    }
  | { status: "open"; url: string; ready: boolean }
  /** byUser when it was Disconnect, not the stream page quitting. */
  | { status: "ended"; byUser: boolean };

type Keyboard = { lock?: (keys?: string[]) => Promise<void> };

const LABEL = protocolLabel("moonlight");

const MoonlightApp = React.forwardRef<MoonlightAppHandle, MoonlightAppProps>(
  function MoonlightApp({ hostId, ...props }, ref) {
    const { t } = useTranslation();
    const host = useHost(hostId) as RemoteHostLogin | null | undefined;
    // A tab restored before the host list arrives waits for it.
    const [waited, setWaited] = useState(false);
    useEffect(() => {
      const timer = setTimeout(() => setWaited(true), 3000);
      return () => clearTimeout(timer);
    }, []);

    if (!host) {
      const loading = !!hostId && !waited;
      return (
        <Pane className="relative h-full w-full">
          <ConnectionScreen
            status={loading ? "connecting" : "error"}
            message={t("common.loading")}
            unavailable={
              loading ? null : { title: t("remoteDesktop.hostNotFound") }
            }
          />
        </Pane>
      );
    }
    return (
      <ConnectionLogProvider>
        <MoonlightSession ref={ref} host={host} {...props} />
      </ConnectionLogProvider>
    );
  },
);

const MoonlightSession = React.forwardRef<
  MoonlightAppHandle,
  Omit<MoonlightAppProps, "hostId"> & { host: RemoteHostLogin }
>(function MoonlightSession(
  { host, tabId, isVisible = true, onEditHost },
  ref,
) {
  const { t } = useTranslation();
  const tabs = useTabs();
  const { addLog, clearLogs } = useConnectionLog();
  const [session, setSession] = useState<Session>({ status: "connecting" });
  const [noH264, setNoH264] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const root = useRef<HTMLElement>(null);
  const screen = useSessionFullscreen(root);
  // Bumped by each launch and on unmount, so an older one stops.
  const run = useRef(0);

  const hostId = Number(host.id);
  const hostName = host.name || host.ip || String(host.id);
  const { syncId, connectionOrigin } = host;

  const launch = useCallback(async () => {
    const current = ++run.current;
    const stale = () => current !== run.current;
    clearLogs();
    setSession({ status: "connecting" });
    addLog({
      type: "info",
      stage: "guac_token",
      message: t("hosts.moonlight.loading"),
    });
    try {
      const origin = await moonlightOrigin(connectionOrigin);
      if (isElectron() && origin === "remote" && !(await linkedServerUrl())) {
        throw new Error(t("errors.remoteServerRequired"));
      }
      const { url, app } = await launchMoonlight(origin, hostId, syncId);
      if (stale()) return;
      addLog({
        type: "info",
        stage: "guac_connecting",
        message: t("hosts.moonlight.opening", { app }),
      });
      setSession({ status: "open", url, ready: false });
      logActivity("moonlight", hostId, hostName).catch(() => {});
    } catch (error) {
      if (stale()) return;
      const { code, requestTab, requestKind } = error as RemoteApiError;
      const message = moonlightErrorText(t, error);
      addLog({ type: "error", stage: "error", message });
      const access = code === "access-required" || code === "access-denied";
      setSession({
        status: "failed",
        message,
        requestTab: access ? (requestTab ?? "") : null,
        verify: requestKind === "verify",
      });
    }
  }, [hostId, hostName, syncId, connectionOrigin, addLog, clearLogs, t]);

  // Only another host starts over by itself, not a renamed one.
  const launchRef = useRef(launch);
  launchRef.current = launch;
  useEffect(() => {
    void launchRef.current();
    return () => {
      run.current += 1;
    };
  }, [hostId]);

  useEffect(() => {
    let live = true;
    void canPlayH264().then((ok) => {
      if (live) setNoH264(!ok);
    });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const keys = keyboardLockRequest(event, frame.current?.contentWindow);
      if (keys === null) return;
      const { keyboard } = navigator as Navigator & { keyboard?: Keyboard };
      void keyboard?.lock?.(keys)?.catch(() => undefined);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const ready = session.status === "open" && session.ready;
  useEffect(() => {
    if (ready && isVisible) frame.current?.focus();
  }, [ready, isVisible]);

  const end = useCallback((byUser: boolean) => {
    run.current += 1;
    setSession({ status: "ended", byUser });
  }, []);

  useImperativeHandle(ref, () => ({
    disconnect: () => end(true),
    isConnected: () => ready,
    reconnect: () => void launch(),
  }));

  // The page loads once. It goes elsewhere only when the stream is over.
  const onLoad = () => {
    if (session.status !== "open") return;
    if (session.ready) {
      end(false);
      return;
    }
    setSession({ ...session, ready: true });
    addLog({
      type: "success",
      stage: "guac_ready",
      message: t("remoteDesktop.sessionReady", { type: LABEL }),
    });
  };

  const detail = host.ip ? `${LABEL} | ${host.ip}` : LABEL;
  const closeTab = tabId ? () => tabs.closeTab(tabId) : undefined;
  const retry = () => void launch();

  if (session.status === "ended") {
    return (
      <Pane className="relative h-full w-full">
        <ConnectionScreen
          status="disconnected"
          host={hostName}
          detail={detail}
          disconnectedMessage={t(
            session.byUser
              ? "remoteDesktop.disconnected"
              : "hosts.moonlight.ended",
          )}
          onManualRetry={retry}
          onEditHost={onEditHost}
          onClose={closeTab}
        />
      </Pane>
    );
  }

  if (session.status !== "open") {
    const failed = session.status === "failed" ? session : null;
    const requestTab = failed?.requestTab;
    return (
      <Pane className="relative h-full w-full">
        {asksForFactor({
          requestTab: requestTab ?? null,
          requestKind: failed?.verify ? "verify" : undefined,
        }) && (
          <ConnectVerifyPrompt
            onVerified={retry}
            onCancel={() =>
              setSession((now) =>
                now.status === "failed" ? { ...now, requestTab: "" } : now,
              )
            }
          />
        )}
        <ConnectionScreen
          status={failed ? "error" : "connecting"}
          host={hostName}
          message={t("remoteDesktop.connecting", { type: LABEL })}
          detail={detail}
          errorDetail={failed?.message}
          onManualRetry={retry}
          onEditHost={requestTab ? undefined : onEditHost}
          onClose={closeTab}
          extraActions={
            requestTab ? (
              <Button
                onClick={() =>
                  tabs.openSingletonTab(requestTab, { data: { hostId } })
                }
              >
                <ShieldIcon />
                {t(
                  failed?.verify
                    ? "remoteDesktop.verifyAccess"
                    : "remoteDesktop.requestAccess",
                )}
              </Button>
            ) : undefined
          }
        />
      </Pane>
    );
  }

  const settings = readToolbarValues(
    (host.pluginSettings?.[PLUGIN_ID] ?? {}) as Record<string, unknown>,
  );
  const showToolbar = hostRemoteOptions(host).enableToolbar;
  const floating = screen.fullscreen && showToolbar;
  const top = settings.position === "top";
  const toolbar = showToolbar && (
    <GuacamoleToolbar
      displayRef={{ current: null }}
      protocol="moonlight"
      settings={settings}
      floating={floating}
      fullscreen={screen.fullscreen}
      onToggleFullscreen={screen.toggle}
      onDisconnect={() => end(true)}
    />
  );

  return (
    <Pane ref={root} className="relative flex h-full w-full flex-col">
      {floating ? (
        <>
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-0 z-40 h-2"
            onPointerEnter={() => screen.setRevealed(true)}
            onClick={() => screen.setRevealed(true)}
          />
          {screen.revealed && (
            // The stream takes every pointer move, so leaving the bar hides it.
            <div
              className="absolute inset-x-0 top-0 z-50 p-2"
              onPointerLeave={() => screen.setRevealed(false)}
            >
              {toolbar}
            </div>
          )}
        </>
      ) : (
        top && toolbar
      )}
      <Pane
        edge={showToolbar && !floating && top ? "top" : "none"}
        className="flex min-h-0 w-full flex-1 flex-col"
      >
        {noH264 && !screen.fullscreen && (
          <p className="px-3 py-2 text-small text-fg-dim">
            {t("hosts.moonlight.noH264")}
          </p>
        )}
        <div className="relative min-h-0 w-full flex-1">
          {!session.ready && (
            <ConnectionScreen
              overlay
              status="connecting"
              host={hostName}
              message={t("remoteDesktop.connecting", { type: LABEL })}
              detail={detail}
              onClose={closeTab}
            />
          )}
          <iframe
            key={session.url}
            ref={frame}
            title={t("hosts.moonlight.frameTitle", { host: hostName })}
            src={session.url}
            sandbox={STREAM_SANDBOX}
            allow={STREAM_ALLOW}
            referrerPolicy="no-referrer"
            className="block h-full w-full"
            onLoad={onLoad}
          />
        </div>
      </Pane>
      {!floating && !top && toolbar}
    </Pane>
  );
});

export default MoonlightApp;
