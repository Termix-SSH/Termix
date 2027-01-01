import { watchGuacamoleConnectionId } from "./guacamole-session-id";
import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useImperativeHandle,
} from "react";
import type Guacamole from "guacamole-common-js";
import {
  GuacamoleDisplay,
  type GuacamoleDisplayHandle,
  type GuacamoleTouchMode,
} from "./GuacamoleDisplay.tsx";
import {
  hostLimits,
  type SessionLimits,
  type SessionChoices,
} from "./guacamole-api";
import { readConfiguredDimension } from "./guacamole-display-size.ts";
import {
  useHost,
  useTranslation,
  useConnectionRetry,
  useTabs,
} from "@/app-api";
import { ConnectionLogProvider } from "@/components/connection/ConnectionLogContext";
import { useConnectionLog } from "@/components/connection/use-connection-log";
import type { ConnectionOrigin } from "@/api/connection-origin";
import {
  type Protocol,
  protocolLabel,
  type RemoteHostLogin,
} from "./host-remote";
import {
  savedHostConfig,
  type GuacamoleHostConfig,
  type GuacamoleQuickHost,
} from "./host-config.ts";
import { anyErrorMessage } from "@/lib/error-message";
import { DEFAULT_TOOLBAR_SETTINGS } from "./toolbar-settings.ts";
import { GuacamoleFileBrowser } from "./GuacamoleFileBrowser.tsx";
import { MonitorWindowViews } from "./MonitorWindows.tsx";
import { createMonitorWindows } from "./monitor-windows.ts";
import { useSessionMicrophone } from "./session-microphone.ts";
import type { CopiedFiles } from "./session-clipboard.ts";
import { RemoteSidePanel, type RemoteSidePanelState } from "./RemoteSidePanel";
import { canUploadToRdpDrive } from "./guacamole-file-drop.ts";
import { needsRdpCredentialPrompt } from "./rdp-credential-prompt";
import { MAX_AUTO_RECONNECTS, STEADY_SESSION_MS } from "./tunnel-watch";
import { waitsForPerson } from "@/components/connection/connection-reason";
import { ConnectionScreen } from "@/components/connection/ConnectionScreen";
import { Pane } from "@/components/pane";
import { type PromptedLogin } from "./RemoteLoginPrompt.tsx";
import { useAskedLogin } from "./use-asked-login.ts";
import { type RustdeskPrompt } from "./RustdeskLoginPrompt.tsx";
import { rustdeskPromptFor } from "@/features/remote-desktop/rustdesk-prompt.ts";
import {
  acceptQuestion,
  type GatewayAnswers,
  type GatewayQuestion,
} from "./gateway-question.ts";
import type { RustdeskDisplays } from "./rustdesk-video.ts";
import { useSessionFullscreen } from "./use-session-fullscreen.ts";
import { recordingFromToken, sessionShareTarget } from "./session-actions";
import { useSharing } from "@/features/session-sharing/sharing-store";
import { recordingRefusal } from "@/features/session-recording/live";
import type { SessionRecording } from "@/types/session-recording/live";
import { logSessionActivity, requestSessionToken } from "./session-token.ts";
import { useDroppedFiles } from "./use-dropped-files.ts";
import { SessionFrame } from "./SessionFrame.tsx";
import { SessionToolbar } from "./SessionToolbar.tsx";
import {
  SessionOverlays,
  SessionPrompts,
  SessionStartScreen,
} from "./SessionScreens.tsx";

/** Opens a display the server already connects. Called for every reconnect. */
export type OpenScreen = () => Promise<{ token: string; sessionId?: string }>;

interface GuacamoleAppProps {
  hostId?: string;
  tabId?: string;
  protocol?: Protocol;
  isVisible?: boolean;
  /** A quick-connect host: never saved, so the token is minted from its fields. */
  quickConnectHost?: GuacamoleQuickHost;
  /** Another feature's screen, such as a VM console: it opens the session. */
  openScreen?: OpenScreen;
  /** Opens the host editor from the connection screen. */
  onEditHost?: () => void;
}

export interface GuacamoleAppHandle {
  disconnect: () => void;
  isConnected: () => boolean;
  paste: (text: string) => void;
  /** The tab bar's refresh. The shell calls `refresh` on every tab switch. */
  reconnect: () => void;
}

const GuacamoleApp = React.forwardRef<GuacamoleAppHandle, GuacamoleAppProps>(
  function GuacamoleApp(
    {
      hostId,
      tabId,
      protocol,
      isVisible = true,
      quickConnectHost,
      openScreen,
      onEditHost,
    },
    ref,
  ) {
    const { t } = useTranslation();
    const savedHost = useHost(quickConnectHost ? undefined : hostId);
    const hostConfig: GuacamoleHostConfig | null = quickConnectHost
      ? quickConnectHost
      : savedHost
        ? savedHostConfig(savedHost as RemoteHostLogin, protocol)
        : null;
    // The host list loads with the shell; a tab restored before it arrives
    // waits for it instead of reporting the host missing.
    const [waited, setWaited] = useState(false);
    useEffect(() => {
      const timer = setTimeout(() => setWaited(true), 3000);
      return () => clearTimeout(timer);
    }, []);
    const loading = !hostConfig && !!hostId && !waited;

    if (loading || !hostConfig || !hostId) {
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
        <GuacamoleAppInner
          hostId={quickConnectHost ? 0 : parseInt(hostId, 10)}
          hostConfig={hostConfig}
          hostName={hostConfig.name || hostConfig.ip || String(hostId ?? "")}
          tabId={tabId}
          protocol={protocol}
          isVisible={isVisible}
          openScreen={openScreen}
          onEditHost={quickConnectHost ? undefined : onEditHost}
          ref={ref}
        />
      </ConnectionLogProvider>
    );
  },
);

interface GuacamoleAppInnerProps {
  hostId: number;
  hostConfig: GuacamoleHostConfig;
  hostName: string;
  tabId?: string;
  protocol?: Protocol;
  isVisible: boolean;
  openScreen?: OpenScreen;
  onEditHost?: () => void;
}

const GuacamoleAppInner = React.forwardRef<
  GuacamoleAppHandle,
  GuacamoleAppInnerProps
>(function GuacamoleAppInner(
  {
    hostId,
    hostConfig,
    hostName,
    tabId,
    protocol,
    isVisible,
    openScreen,
    onEditHost,
  },
  ref,
) {
  const { t } = useTranslation();
  const { addLog, clearLogs } = useConnectionLog();
  const [token, setToken] = useState<{
    value: string;
    origin: ConnectionOrigin;
  } | null>(null);
  const [guacamoleConnectionId, setGuacamoleConnectionId] = useState<
    string | null
  >(null);
  const [sessionLookup, setSessionLookup] = useState<{
    id: string;
    origin: ConnectionOrigin;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Set when a connect policy refused the session: the request tab, or ""
  // when access is denied with nowhere to ask.
  const [accessTab, setAccessTab] = useState<string | null>(null);
  const [accessVerify, setAccessVerify] = useState(false);
  const tabsApi = useTabs();
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [isDisplayReady, setIsDisplayReady] = useState(false);
  // The user ended the session; it stays down until Reconnect.
  const [ended, setEnded] = useState(false);
  const [touchMode, setTouchMode] = useState<GuacamoleTouchMode | null>(() =>
    typeof window !== "undefined" &&
    (navigator.maxTouchPoints > 0 || "ontouchstart" in window)
      ? "touchscreen"
      : null,
  );
  useEffect(() => {
    if (!isDisplayReady || !sessionLookup) return;
    return watchGuacamoleConnectionId(
      sessionLookup.id,
      sessionLookup.origin,
      setGuacamoleConnectionId,
    );
  }, [isDisplayReady, sessionLookup]);
  const displayRef = useRef<GuacamoleDisplayHandle>(null);
  const [displayZoom, setDisplayZoom] = useState(1);
  const [filesystem, setFilesystem] = useState<Guacamole.Object | null>(null);
  // What the server says: input is dropped there, not only here.
  const [viewOnly, setViewOnly] = useState(false);
  // The server says on connect whether it can switch.
  const [viewOnlySupported, setViewOnlySupported] = useState(false);
  // A reconnect is a new session that knows nothing of it.
  const wantsViewOnly = useRef(false);
  const [recording, setRecording] = useState<SessionRecording | null>(null);
  const [sidePanel, setSidePanel] = useState<RemoteSidePanelState | null>(null);

  const guacConfig = hostConfig.guacamoleConfig ?? {};
  const [sessionLimits, setSessionLimits] = useState<SessionLimits | null>(
    null,
  );
  const limits = sessionLimits ?? hostLimits(guacConfig);

  const {
    fileBrowserOpen,
    setFileBrowserOpen,
    pendingUploads,
    setPendingUploads,
    onDropFiles,
    onDropUnavailable,
  } = useDroppedFiles(displayRef, filesystem, limits.upload);

  const resolvedProtocolForConnect: Protocol =
    protocol ?? hostConfig.connectionType ?? "rdp";
  const needsCredentialPrompt = needsRdpCredentialPrompt({
    protocol: resolvedProtocolForConnect,
    rdpAuthType: hostConfig.rdpAuthType,
    authOverrides: hostConfig.authOverrides,
  });

  const [promptedCredentials, setPromptedCredentials] =
    useState<PromptedLogin | null>(null);
  const [promptOpen, setPromptOpen] = useState(needsCredentialPrompt);
  const {
    setAsked: setAskedLogin,
    asks: asksLogin,
    prefill: loginPrefill,
  } = useAskedLogin(
    needsCredentialPrompt,
    hostConfig.domain,
    resolvedProtocolForConnect === "rdp",
  );
  // RustDesk says it needs a password or a code only after it answered.
  const [rustdeskPrompt, setRustdeskPrompt] = useState<RustdeskPrompt | null>(
    null,
  );
  const rustdeskLogin = useRef<{ password?: string; code?: string }>({});
  // The RD Gateway asks about its certificate or shows a message.
  const [gatewayQuestion, setGatewayQuestion] =
    useState<GatewayQuestion | null>(null);
  const gatewayAnswers = useRef<GatewayAnswers>({});
  const [displays, setDisplays] = useState<RustdeskDisplays | null>(null);
  const [choices, setChoices] = useState<SessionChoices>({
    quality: "auto",
    sound: true,
  });
  const [copiedFiles, setCopiedFiles] = useState<CopiedFiles | null>(null);
  // Kept over a reconnect, so the windows stay where they are.
  const [monitorWindows] = useState(createMonitorWindows);
  useEffect(() => () => monitorWindows.dispose(), [monitorWindows]);
  useEffect(() => {
    if (ended) monitorWindows.closeAll();
  }, [ended, monitorWindows]);
  const rootRef = useRef<HTMLElement>(null);
  const savedHost = useHost(hostId ? String(hostId) : undefined);
  const microphone = useSessionMicrophone(savedHost);
  // The Share button shows once the server said sharing is on.
  useSharing();
  const screen = useSessionFullscreen(rootRef);

  // Assigned below, once handleReconnect exists; the shell's tab refresh calls it.
  const reconnectRef = useRef<() => void>(() => {});
  const disconnectRef = useRef<() => void>(() => {});

  useImperativeHandle(ref, () => ({
    disconnect: () => disconnectRef.current(),
    isConnected: () => displayRef.current?.isConnected() === true,
    paste: (text) => displayRef.current?.paste(text),
    reconnect: () => reconnectRef.current(),
  }));

  // Bumped by every token fetch and on unmount, so an older fetch still
  // awaiting stops instead of logging and minting a second token.
  const tokenRunRef = useRef(0);
  useEffect(
    () => () => {
      tokenRunRef.current++;
    },
    [],
  );

  const fetchToken = useCallback(async (): Promise<boolean> => {
    const run = ++tokenRunRef.current;
    const stale = () => run !== tokenRunRef.current;
    setToken(null);
    setIsDisplayReady(false);
    setSessionLookup(null);
    setGuacamoleConnectionId(null);
    setError(null);
    setDisplays(null);
    setRecording(null);

    if (openScreen) {
      const opened = await openScreen();
      if (stale()) return false;
      setSessionLookup(
        opened.sessionId ? { id: opened.sessionId, origin: "local" } : null,
      );
      setToken({ value: opened.token, origin: "local" });
      return true;
    }

    const minted = await requestSessionToken({
      hostId,
      hostName,
      hostConfig,
      requested: protocol,
      protocol: resolvedProtocolForConnect,
      tabId,
      choices,
      prompted: promptedCredentials,
      rustdeskLogin,
      gatewayAnswers: gatewayAnswers.current,
      stale,
      addLog,
      t,
    });
    if (!minted || stale()) return false;
    const { origin, result } = minted;
    if (result?.needsLogin) {
      setAskedLogin(result.needsLogin);
      setPromptedCredentials(null);
      setPromptOpen(true);
      return false;
    }
    if (result) {
      if (result.wakeProblem) {
        addLog({
          type: "warning",
          stage: "guac_token",
          message: result.wakeProblem,
        });
      }
      setSessionLookup(
        result.termixConnectId ? { id: result.termixConnectId, origin } : null,
      );
      setRecording(recordingFromToken(result));
      setSessionLimits(result.limits ?? null);
      setToken({ value: result.token, origin });
      logSessionActivity({
        hostId,
        hostName,
        protocol: resolvedProtocolForConnect,
      });
    }
    return true;
  }, [
    hostId,
    hostName,
    protocol,
    promptedCredentials,
    resolvedProtocolForConnect,
    hostConfig,
    tabId,
    choices,
    openScreen,
    addLog,
    t,
    setAskedLogin,
  ]);

  const tokenRetry = useConnectionRetry({
    connect: async () => {
      const run = tokenRunRef.current + 1;
      try {
        if (await fetchToken()) tokenRetryRef.current.markConnected();
      } catch (err: unknown) {
        if (run !== tokenRunRef.current) return;
        const refused = recordingRefusal(err as object);
        const message =
          refused ?? anyErrorMessage(err, t("remoteDesktop.failedToConnect"));
        setError(message || t("remoteDesktop.failedToConnect"));
        addLog({ type: "error", stage: "error", message });
        if (refused) return tokenRetryRef.current.reset();
        const code = (err as { code?: unknown })?.code;
        if (code === "access-required" || code === "access-denied") {
          const tab = (err as { requestTab?: unknown }).requestTab;
          setAccessTab(typeof tab === "string" ? tab : "");
          setAccessVerify(
            (err as { requestKind?: unknown }).requestKind === "verify",
          );
        }
        tokenRetryRef.current.markFailed();
      }
    },
    enabled:
      accessTab === null && (!needsCredentialPrompt || !!promptedCredentials),
    autoStart: false,
  });
  const tokenRetryRef = useRef(tokenRetry);
  tokenRetryRef.current = tokenRetry;

  useEffect(() => {
    if (needsCredentialPrompt && !promptedCredentials) {
      setPromptOpen(true);
      return;
    }
    clearLogs();
    tokenRetryRef.current.reset();
    tokenRetryRef.current.retryNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reconnects only for another host, protocol, login or choice
  }, [hostId, protocol, needsCredentialPrompt, promptedCredentials, choices]);

  const handleReconnect = useCallback(
    (keepLogin = false) => {
      setEnded(false);
      setConnectionError(null);
      setError(null);
      setToken(null);
      setIsDisplayReady(false);
      // The old session's drive. The new one sends its own.
      setFilesystem(null);
      if (asksLogin && !keepLogin) {
        setPromptedCredentials(null);
        setPromptOpen(true);
        return;
      }
      clearLogs();
      tokenRetryRef.current.reset();
      tokenRetryRef.current.retryNow();
    },
    [asksLogin, clearLogs],
  );

  reconnectRef.current = () => handleReconnect();

  const disconnectSession = useCallback(() => {
    // Also drops a connect that is still under way or waiting to try again.
    tokenRunRef.current++;
    tokenRetryRef.current.reset();
    displayRef.current?.disconnect();
    setIsDisplayReady(false);
    setEnded(true);
  }, []);
  disconnectRef.current = disconnectSession;

  // A session lost while the tab was hidden comes back on its own (issue #104).
  const autoReconnects = useRef(0);
  const connectedAt = useRef(0);
  const handleLost = useCallback(
    (failure?: string) => {
      if (failure && waitsForPerson({ message: failure })) {
        setConnectionError(failure);
        return;
      }
      if (Date.now() - connectedAt.current > STEADY_SESSION_MS)
        autoReconnects.current = 0;
      if (
        (resolvedProtocolForConnect === "rdp" &&
          hostConfig.rdpAutoReconnect === false) ||
        autoReconnects.current >= MAX_AUTO_RECONNECTS
      ) {
        setConnectionError(t("remoteDesktop.connectionLost"));
        return;
      }
      autoReconnects.current += 1;
      addLog({
        type: "warning",
        stage: "connection",
        message: t("remoteDesktop.reconnectingAfterLost"),
      });
      handleReconnect();
    },
    [
      resolvedProtocolForConnect,
      hostConfig.rdpAutoReconnect,
      handleReconnect,
      addLog,
      t,
    ],
  );

  // A token opens one display, so a new touch mode needs a fresh one.
  const handleTouchModeChange = useCallback(
    (mode: GuacamoleTouchMode | null) => {
      setTouchMode(mode);
      setConnectionError(null);
      tokenRetryRef.current.reset();
      tokenRetryRef.current.retryNow();
    },
    [],
  );

  const typeLabel = protocolLabel(resolvedProtocolForConnect);
  const address = [hostConfig.username, hostConfig.ip]
    .filter(Boolean)
    .join("@");
  const connectingText = t("remoteDesktop.connecting", { type: typeLabel });
  const detail = [typeLabel, address].filter(Boolean).join(" | ");
  const closeTab = tabId ? () => tabsApi.closeTab(tabId) : undefined;

  if (promptOpen || rustdeskPrompt || gatewayQuestion) {
    return (
      <SessionPrompts
        hostName={hostName}
        loginOpen={promptOpen}
        loginPrefill={loginPrefill}
        onLogin={(login) => {
          setPromptedCredentials(login);
          setPromptOpen(false);
        }}
        rustdesk={rustdeskPrompt}
        onRustdesk={(prompt, value) => {
          rustdeskLogin.current =
            prompt.kind === "code"
              ? { ...rustdeskLogin.current, code: value }
              : { password: value };
          setRustdeskPrompt(null);
          handleReconnect();
        }}
        gateway={gatewayQuestion}
        onGateway={(question) => {
          gatewayAnswers.current = acceptQuestion(
            gatewayAnswers.current,
            question,
          );
          setGatewayQuestion(null);
          handleReconnect(true);
        }}
        onCancel={() => {
          setPromptOpen(false);
          setRustdeskPrompt(null);
          setGatewayQuestion(null);
          setEnded(true);
        }}
      />
    );
  }

  if (ended) {
    return (
      <Pane className="relative h-full w-full">
        <ConnectionScreen
          status="disconnected"
          host={hostName}
          detail={detail}
          disconnectedMessage={t("remoteDesktop.disconnected")}
          onManualRetry={() => handleReconnect()}
          onEditHost={onEditHost}
          onClose={closeTab}
        />
      </Pane>
    );
  }

  if (error || !token) {
    return (
      <SessionStartScreen
        hostId={hostId}
        hostName={hostName}
        message={connectingText}
        detail={detail}
        error={error}
        accessTab={accessTab}
        accessVerify={accessVerify}
        retry={tokenRetry}
        onAccessTab={setAccessTab}
        onReconnect={() => handleReconnect()}
        onEditHost={onEditHost}
        onClose={closeTab}
      />
    );
  }

  const resolvedProtocol = resolvedProtocolForConnect;
  const origin = sessionLookup?.origin === "remote" ? "remote" : "local";
  // A console another feature opened has no host of its own to share.
  const shareTarget = sessionShareTarget({
    sessionId: isDisplayReady && !openScreen ? guacamoleConnectionId : null,
    hostId,
    protocol: resolvedProtocol,
    tabInstanceId: tabId,
    origin,
  });
  const toolbarSettings = hostConfig.toolbar ?? DEFAULT_TOOLBAR_SETTINGS;
  const showToolbar = hostConfig.showToolbar !== false;
  const floatingBar = screen.fullscreen && showToolbar;
  const toolbar = showToolbar ? (
    <SessionToolbar
      displayRef={displayRef}
      displays={displays}
      monitorWindows={monitorWindows}
      copiedFiles={copiedFiles}
      floating={floatingBar}
      onDisconnect={disconnectSession}
      microphone={microphone}
      config={guacConfig}
      protocol={resolvedProtocol}
      touchMode={touchMode}
      hasFilesystem={filesystem !== null}
      fileBrowserOpen={fileBrowserOpen}
      onToggleFileBrowser={() => setFileBrowserOpen((open) => !open)}
      viewOnly={viewOnly}
      viewOnlySupported={viewOnlySupported}
      onViewOnly={(on) => {
        wantsViewOnly.current = on;
        displayRef.current?.setViewOnly(on);
      }}
      recordingState={recording}
      host={hostName}
      limits={limits}
      onTouchModeChange={handleTouchModeChange}
      zoom={displayZoom}
      settings={toolbarSettings}
      choices={choices}
      onChoices={setChoices}
      shareTarget={shareTarget}
      savedHost={savedHost}
      fullscreen={screen.fullscreen}
      onToggleFullscreen={screen.toggle}
      hostId={hostId}
      sessionId={guacamoleConnectionId}
      origin={origin}
      tabId={tabId}
      onSidePanel={setSidePanel}
    />
  ) : null;

  return (
    <SessionFrame
      ref={rootRef}
      toolbar={toolbar}
      position={toolbarSettings.position}
      screen={screen}
      after={<MonitorWindowViews monitors={monitorWindows} />}
    >
      <div className="relative min-h-0 min-w-0 flex-1">
        <SessionOverlays
          hostId={hostId}
          hostName={hostName}
          message={connectingText}
          detail={detail}
          ready={isDisplayReady}
          connectionError={connectionError}
          recording={recording}
          microphone={microphone}
          protocol={resolvedProtocol}
          config={guacConfig}
          hasToolbar={showToolbar}
          floating={floatingBar}
          fullscreen={screen.fullscreen}
          tabId={tabId}
          shareTarget={shareTarget}
          host={savedHost}
          onReconnect={() => handleReconnect()}
          onLeaveFullscreen={screen.toggle}
          onEditHost={onEditHost}
          onClose={closeTab}
        />
        <GuacamoleDisplay
          key={token.value}
          ref={displayRef}
          connectionConfig={{
            token: token.value,
            protocol: resolvedProtocol,
            type: resolvedProtocol,
            connectionOrigin: token.origin,
            width: readConfiguredDimension(guacConfig.width),
            rdpAutoResize: hostConfig.rdpAutoResize,
            height: readConfiguredDimension(guacConfig.height),
            dpi: readConfiguredDimension(guacConfig.dpi),
          }}
          isVisible={isVisible}
          touchMode={touchMode}
          allowUpload={canUploadToRdpDrive(
            limits.upload,
            limits.drive,
            filesystem !== null,
          )}
          onConnect={() => {
            connectedAt.current = Date.now();
            setConnectionError(null);
            setIsDisplayReady(true);
            if (wantsViewOnly.current) displayRef.current?.setViewOnly(true);
          }}
          onViewOnlyChange={(on) => {
            setViewOnlySupported(true);
            setViewOnly(on);
          }}
          onRecording={setRecording}
          onGatewayQuestion={setGatewayQuestion}
          onDisplays={setDisplays}
          monitors={monitorWindows}
          microphone={microphone}
          onCopiedFiles={setCopiedFiles}
          onLost={handleLost}
          onError={(err) => {
            const prompt =
              resolvedProtocol === "rustdesk" ? rustdeskPromptFor(err) : null;
            if (prompt) {
              setRustdeskPrompt(prompt);
              return;
            }
            // The first error says why; a later generic one must not hide it.
            setConnectionError((shown) => shown ?? err);
            addLog({ type: "error", stage: "error", message: err });
          }}
          onStageChange={(stage) => {
            const type = protocolLabel(resolvedProtocol);
            switch (stage) {
              case "guac_connecting":
                addLog({
                  type: "info",
                  stage,
                  message: t("remoteDesktop.openingSession", { type }),
                });
                break;
              case "guac_handshake":
                addLog({
                  type: "info",
                  stage,
                  message: t("remoteDesktop.negotiating", { type }),
                });
                break;
              case "guac_ready":
                addLog({
                  type: "success",
                  stage,
                  message: t("remoteDesktop.sessionReady", { type }),
                });
                break;
              default:
                break;
            }
          }}
          onZoomChange={setDisplayZoom}
          onFilesystem={setFilesystem}
          onDropFiles={onDropFiles}
          onDropUnavailable={onDropUnavailable}
        />
      </div>
      {filesystem && fileBrowserOpen && (
        <GuacamoleFileBrowser
          filesystem={filesystem}
          allowUpload={limits.upload}
          allowDownload={limits.download}
          pendingUploads={pendingUploads}
          onPendingUploadsHandled={() => setPendingUploads([])}
          onClose={() => setFileBrowserOpen(false)}
        />
      )}
      {sidePanel && (
        <RemoteSidePanel
          panel={sidePanel}
          hostId={hostId}
          onClose={() => setSidePanel(null)}
        />
      )}
    </SessionFrame>
  );
});

export default GuacamoleApp;
