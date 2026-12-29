import { WakeButton } from "@/features/wake-on-lan/WakeButton";
import { CheckButton } from "@/hosts/check/CheckButton";
import { watchGuacamoleConnectionId } from "./guacamole-session-id";
import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useImperativeHandle,
} from "react";
import type Guacamole from "guacamole-common-js";
import { toast } from "sonner";
import {
  GuacamoleDisplay,
  type GuacamoleDisplayHandle,
  type GuacamoleTouchMode,
} from "./GuacamoleDisplay.tsx";
import {
  getGuacamoleTokenFromHost,
  hostLimits,
  type SessionLimits,
  getRemoteDesktopStatus,
  type SessionChoices,
} from "./guacamole-api";
import { readConfiguredDimension } from "./guacamole-display-size.ts";
import { getGuacamoleToken } from "./guacamole-api";
import {
  useHost,
  useTranslation,
  useConnectionRetry,
  useTabs,
  logActivity,
} from "@/app-api";
import { ConnectionLogProvider } from "@/components/connection/ConnectionLogContext";
import { useConnectionLog } from "@/components/connection/use-connection-log";
import { isElectron } from "@/lib/electron";
import { remoteServerUrl as linkedServerUrl } from "@/plugin-host/desktop";
import {
  resolveConnectionOrigin,
  type ConnectionOrigin,
} from "@/api/connection-origin";
import {
  PLUGIN_ID,
  hostRemoteOptions,
  type Protocol,
  protocolLabel,
  rdpDomain,
  type RemoteHostLogin,
  type GuacamoleConfig,
} from "./host-remote";
import { anyErrorMessage } from "@/lib/error-message";
import { GuacamoleToolbar } from "./GuacamoleToolbar.tsx";
import {
  DEFAULT_TOOLBAR_SETTINGS,
  readToolbarValues,
  type ToolbarSettings,
} from "./toolbar-settings.ts";
import { GuacamoleFileBrowser } from "./GuacamoleFileBrowser.tsx";
import { MonitorWindowViews } from "./MonitorWindows.tsx";
import { createMonitorWindows } from "./monitor-windows.ts";
import { MicrophoneButton, MicrophoneMark } from "./MicrophoneMark.tsx";
import { useSessionMicrophone } from "./session-microphone.ts";
import { canUseMicrophone } from "./microphone-capture.ts";
import type { CopiedFiles } from "./session-clipboard.ts";
import { RemoteSidePanel, type RemoteSidePanelState } from "./RemoteSidePanel";
import { describeUploadError } from "./guacamole-filesystem.ts";
import { canUploadToRdpDrive } from "./guacamole-file-drop.ts";
import { needsRdpCredentialPrompt } from "./rdp-credential-prompt";
import { MAX_AUTO_RECONNECTS } from "./tunnel-watch";
import { ConnectionScreen } from "@/components/connection/ConnectionScreen";
import { Pane } from "@/components/pane";
import { Button } from "@/components/button";
import { ShieldIcon } from "@/components/icons";
import { ConnectVerifyPrompt } from "@/auth/StepUpPrompt";
import { asksForFactor } from "@/auth/step-up.ts";
import { RemoteLoginPrompt, type PromptedLogin } from "./RemoteLoginPrompt.tsx";
import { loginToSend, useAskedLogin } from "./use-asked-login.ts";
import {
  RustdeskLoginPrompt,
  type RustdeskPrompt,
} from "./RustdeskLoginPrompt.tsx";
import { rustdeskPromptFor } from "@/features/remote-desktop/rustdesk-prompt.ts";
import { GatewayPrompt } from "./GatewayPrompt.tsx";
import {
  acceptQuestion,
  type GatewayAnswers,
  type GatewayQuestion,
} from "./gateway-question.ts";
import { supportsH264 } from "./rdp-graphics-decoder";
import {
  supportedRustdeskCodecs,
  type RustdeskDisplays,
} from "./rustdesk-video.ts";
import { useSessionFullscreen } from "./use-session-fullscreen.ts";
import { recordingFromToken } from "./session-actions";
import { SessionSharing } from "@/features/session-sharing/SessionSharing";
import {
  shareAction,
  useSharing,
} from "@/features/session-sharing/sharing-store";
import { recordingRefusal } from "@/features/session-recording/live";
import { RecordingMark } from "@/features/session-recording/RecordingMark";
import type { SessionRecording } from "@/types/session-recording/live";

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

/**
 * What a session needs from its host. A saved host brings its options; a
 * quick-connect host has no row, so it also carries its address and login.
 */
export interface GuacamoleHostConfig {
  name?: string;
  ip: string;
  connectionType?: Protocol;
  domain?: string;
  guacamoleConfig?: GuacamoleConfig;
  rdpAuthType?: string;
  rdpAutoReconnect?: boolean;
  rdpAutoResize?: boolean;
  authOverrides?: RemoteHostLogin["authOverrides"];
  syncId?: string | null;
  connectionOrigin?: "local" | "remote" | null;
  showToolbar?: boolean;
  toolbar?: ToolbarSettings;
  port?: number;
  username?: string;
  password?: string;
  credentialId?: number;
  viewOnly?: boolean;
  /** A quick-connect RustDesk host's own server and options. */
  rustdeskFields?: Record<string, string>;
  /** A quick-connect RDP host's own RD Gateway and options. */
  rdpFields?: Record<string, string | boolean | undefined>;
}

export type GuacamoleQuickHost = GuacamoleHostConfig;

function savedHostConfig(
  host: RemoteHostLogin,
  protocol: Protocol | undefined,
): GuacamoleHostConfig {
  const options = hostRemoteOptions(host);
  const connectionType: Protocol =
    protocol ??
    (options.enableRdp
      ? "rdp"
      : options.enableVnc
        ? "vnc"
        : options.enableArd
          ? "ard"
          : options.enableRustdesk
            ? "rustdesk"
            : "telnet");
  const byId = connectionType === "rustdesk" && !options.rustdeskDirect;
  return {
    name: host.name ?? undefined,
    // By ID there is no address to show.
    ip: (byId && options.rustdeskId) || (host.ip ?? ""),
    connectionType,
    domain: rdpDomain(host),
    guacamoleConfig: options.guacamoleConfig,
    rdpAutoResize: options.rdpAutoResize,
    rdpAuthType: host.protocolAuth?.rdp?.authType,
    rdpAutoReconnect: options.rdpAutoReconnect,
    authOverrides: host.authOverrides,
    syncId: host.syncId,
    connectionOrigin: host.connectionOrigin,
    showToolbar: options.enableToolbar,
    toolbar: readToolbarValues(
      (host.pluginSettings?.[PLUGIN_ID] ?? {}) as Record<string, unknown>,
    ),
  };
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
  const [fileBrowserOpen, setFileBrowserOpen] = useState(false);
  // What the server says: input is dropped there, not only here.
  const [viewOnly, setViewOnly] = useState(false);
  // The server says on connect whether it can switch.
  const [viewOnlySupported, setViewOnlySupported] = useState(false);
  const [recording, setRecording] = useState<SessionRecording | null>(null);
  const [sidePanel, setSidePanel] = useState<RemoteSidePanelState | null>(null);
  const [pendingUploads, setPendingUploads] = useState<File[]>([]);

  const guacConfig = hostConfig.guacamoleConfig ?? {};
  const [sessionLimits, setSessionLimits] = useState<SessionLimits | null>(
    null,
  );
  const limits = sessionLimits ?? hostLimits(guacConfig);

  // Prefer the browsable filesystem's current directory. Before it opens, the
  // direct upload still lands in the redirected drive.
  const handleDropFiles = useCallback(
    (files: File[]) => {
      if (filesystem) {
        setPendingUploads(files);
        setFileBrowserOpen(true);
        return;
      }

      void (async () => {
        for (const file of files) {
          try {
            const display = displayRef.current;
            if (!display) throw new Error("RDP session is not ready");
            await display.uploadFile(file);
            toast.success(
              t("remoteDesktop.files.uploaded", { name: file.name }),
            );
          } catch (error) {
            toast.error(
              describeUploadError(error, (key) =>
                t(`remoteDesktop.files.${key}`, { name: file.name }),
              ),
            );
          }
        }
      })();
    },
    [filesystem, t],
  );

  const handleDropUnavailable = useCallback(() => {
    toast.error(
      t(
        limits.upload
          ? "remoteDesktop.files.driveUnavailable"
          : "remoteDesktop.files.uploadDisabled",
      ),
    );
  }, [limits.upload, t]);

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
  } = useAskedLogin(needsCredentialPrompt, hostConfig.domain);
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
  const microphone = useSessionMicrophone();
  const rootRef = useRef<HTMLElement>(null);
  const savedHost = useHost(hostId ? String(hostId) : undefined);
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

    // A session plays the video itself, so it needs a codec both sides know.
    const { password, code } = rustdeskLogin.current;
    const isRustdesk = resolvedProtocolForConnect === "rustdesk";
    const codecs = isRustdesk ? await supportedRustdeskCodecs() : "";
    if (stale()) return false;
    if (isRustdesk && !codecs) {
      throw new Error(
        t(
          window.isSecureContext
            ? "remoteDesktop.rustdesk.videoUnsupported"
            : "remoteDesktop.rustdesk.videoNeedsHttps",
        ),
      );
    }
    const rustdesk = isRustdesk
      ? { codecs, code, fields: hostConfig.rustdeskFields }
      : undefined;
    // A code works once; the password stays for a reconnect.
    rustdeskLogin.current = { password };

    const isRdp = resolvedProtocolForConnect === "rdp";
    const h264 = isRdp && (await supportsH264());
    if (stale()) return false;
    const gateway = isRdp
      ? { ...gatewayAnswers.current, fields: hostConfig.rdpFields }
      : undefined;

    // Outside Electron there is only one backend, so the origin is moot and
    // the API layer ignores it; inside, it decides which backend mints the
    // token and therefore has to match the one the session will run on.
    let resolvedOrigin: ConnectionOrigin = "local";

    if (isElectron()) {
      resolvedOrigin = await resolveConnectionOrigin({
        connectionOrigin: hostConfig.connectionOrigin,
      });
      if (resolvedOrigin === "remote" && !(await linkedServerUrl())) {
        if (hostConfig.connectionOrigin === "remote") {
          throw new Error(t("errors.remoteServerRequired"));
        }
        resolvedOrigin = "local";
      }
      if (stale()) return false;
    }

    const status = await getRemoteDesktopStatus(resolvedOrigin, {
      hostId,
      protocol: resolvedProtocolForConnect,
      syncId: hostConfig.syncId,
    });
    if (stale()) return false;
    if (status.enabled === false) {
      throw new Error(t("remoteDesktop.disabled"));
    }

    addLog({
      type: "info",
      stage: "guac_token",
      message: t("remoteDesktop.requestingToken", {
        type: protocolLabel(resolvedProtocolForConnect),
      }),
    });
    let waking = false;
    const wake = {
      stale,
      onWaking: () => {
        if (waking) return;
        waking = true;
        addLog({
          type: "info",
          stage: "wake",
          message: t("connection.stage.waking"),
        });
      },
    };
    // hostId 0 is a quick-connect host: nothing to look up, mint the token
    // straight from what the user typed. It cannot be shared or logged as
    // host activity because there is no host row.
    const result =
      hostId === 0
        ? await getGuacamoleToken(
            {
              protocol: resolvedProtocolForConnect,
              hostname: hostConfig.ip,
              port: hostConfig.port,
              username: hostConfig.username,
              password: password ?? hostConfig.password,
              credentialId: hostConfig.credentialId,
              viewOnly: hostConfig.viewOnly,
              domain: hostConfig.domain,
              ignoreCert: true,
              rustdesk,
              gateway,
              h264,
              microphone: canUseMicrophone(),
            },
            resolvedOrigin,
          )
        : await getGuacamoleTokenFromHost(
            hostId,
            resolvedOrigin,
            protocol,
            loginToSend(promptedCredentials, password),
            hostConfig.syncId,
            tabId,
            choices,
            rustdesk,
            wake,
            gateway,
            h264,
            true,
            canUseMicrophone(),
          );
    if (stale()) return false;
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
        result.termixConnectId
          ? { id: result.termixConnectId, origin: resolvedOrigin }
          : null,
      );
      setRecording(recordingFromToken(result));
      setSessionLimits(result.limits ?? null);
      setToken({ value: result.token, origin: resolvedOrigin });
      if (hostId !== 0) {
        logActivity(resolvedProtocolForConnect, hostId, hostName).catch(
          () => {},
        );
      }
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
  const handleLost = useCallback(() => {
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
  }, [
    resolvedProtocolForConnect,
    hostConfig.rdpAutoReconnect,
    handleReconnect,
    addLog,
    t,
  ]);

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
  const target = [hostConfig.username, hostConfig.ip].filter(Boolean).join("@");
  const connectingText = t("remoteDesktop.connecting", { type: typeLabel });
  const detail = target ? `${typeLabel} | ${target}` : typeLabel;
  const closeTab = tabId ? () => tabsApi.closeTab(tabId) : undefined;

  if (promptOpen) {
    return (
      <Pane className="relative h-full w-full">
        <RemoteLoginPrompt
          host={hostName}
          {...loginPrefill}
          onSubmit={(login) => {
            setPromptedCredentials(login);
            setPromptOpen(false);
          }}
          onCancel={() => {
            setPromptOpen(false);
            setEnded(true);
          }}
        />
      </Pane>
    );
  }

  if (rustdeskPrompt) {
    return (
      <Pane className="relative h-full w-full">
        <RustdeskLoginPrompt
          prompt={rustdeskPrompt}
          onSubmit={(value) => {
            rustdeskLogin.current =
              rustdeskPrompt.kind === "code"
                ? { ...rustdeskLogin.current, code: value }
                : { password: value };
            setRustdeskPrompt(null);
            handleReconnect();
          }}
          onCancel={() => {
            setRustdeskPrompt(null);
            setEnded(true);
          }}
        />
      </Pane>
    );
  }

  if (gatewayQuestion) {
    return (
      <Pane className="relative h-full w-full">
        <GatewayPrompt
          question={gatewayQuestion}
          onAccept={() => {
            gatewayAnswers.current = acceptQuestion(
              gatewayAnswers.current,
              gatewayQuestion,
            );
            setGatewayQuestion(null);
            handleReconnect(true);
          }}
          onCancel={() => {
            setGatewayQuestion(null);
            setEnded(true);
          }}
        />
      </Pane>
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
    const askFactor = asksForFactor({
      requestTab: accessTab,
      requestKind: accessVerify ? "verify" : undefined,
    });
    return (
      <Pane className="relative h-full w-full">
        {askFactor && (
          <ConnectVerifyPrompt
            onVerified={() => {
              setAccessTab(null);
              handleReconnect();
            }}
            // Empty keeps it from trying again on its own.
            onCancel={() => setAccessTab("")}
          />
        )}
        <ConnectionScreen
          status={error ? "error" : "connecting"}
          host={hostName}
          message={connectingText}
          detail={detail}
          errorDetail={error}
          attempt={tokenRetry.attempt}
          maxAttempts={tokenRetry.maxAttempts}
          nextRetryInMs={tokenRetry.nextRetryInMs}
          onManualRetry={() => {
            setAccessTab(null);
            handleReconnect();
          }}
          onEditHost={accessTab ? undefined : onEditHost}
          noAnswerAction={
            !accessTab && !!hostId && <WakeButton hostId={hostId} />
          }
          checkAction={<CheckButton hostId={hostId} hidden={!!accessTab} />}
          onClose={closeTab}
          extraActions={
            accessTab ? (
              <Button
                onClick={() =>
                  tabsApi.openSingletonTab(accessTab, { data: { hostId } })
                }
              >
                <ShieldIcon />
                {t(
                  accessVerify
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

  const resolvedProtocol = resolvedProtocolForConnect;
  const configuredDpi = readConfiguredDimension(guacConfig.dpi);
  const configuredWidth = readConfiguredDimension(guacConfig.width);
  const configuredHeight = readConfiguredDimension(guacConfig.height);

  // A console another feature opened has no host of its own to share.
  const shareTarget =
    isDisplayReady && guacamoleConnectionId && !openScreen
      ? {
          hostId,
          sessionId: guacamoleConnectionId,
          protocol: resolvedProtocol,
          tabInstanceId: tabId,
          origin:
            sessionLookup?.origin === "remote"
              ? ("remote" as const)
              : ("local" as const),
        }
      : null;
  const toolbarSettings = hostConfig.toolbar ?? DEFAULT_TOOLBAR_SETTINGS;
  const showToolbar = hostConfig.showToolbar !== false;
  // In full screen the bar floats over the picture and shows only while the
  // pointer is at the top edge or on the bar.
  const floatingBar = screen.fullscreen && showToolbar;
  const toolbar = (
    <>
      {showToolbar && (
        <GuacamoleToolbar
          displayRef={displayRef}
          displays={displays}
          monitorWindows={monitorWindows}
          copiedFiles={copiedFiles}
          floating={floatingBar}
          onDisconnect={disconnectSession}
          microphone={
            <MicrophoneButton
              microphone={microphone}
              protocol={resolvedProtocol}
              config={guacConfig}
              position={toolbarSettings.position}
            />
          }
          protocol={resolvedProtocol}
          touchMode={touchMode}
          hasFilesystem={filesystem !== null}
          fileBrowserOpen={fileBrowserOpen}
          onToggleFileBrowser={() => setFileBrowserOpen((open) => !open)}
          viewOnly={viewOnly}
          recordingState={recording}
          host={hostName}
          limits={limits}
          onToggleViewOnly={
            viewOnlySupported
              ? () => displayRef.current?.setViewOnly(!viewOnly)
              : undefined
          }
          onTouchModeChange={handleTouchModeChange}
          zoom={displayZoom}
          settings={toolbarSettings}
          choices={choices}
          onChoicesChange={hostId === 0 ? undefined : setChoices}
          onShare={shareAction(shareTarget, savedHost)?.run}
          fullscreen={screen.fullscreen}
          onToggleFullscreen={screen.toggle}
          slotContext={
            typeof hostId === "number"
              ? {
                  hostId,
                  sessionId: guacamoleConnectionId,
                  protocol: resolvedProtocol,
                  tabInstanceId: tabId,
                  origin:
                    sessionLookup?.origin === "remote" ? "remote" : "local",
                  openSidePanel: (
                    id: string,
                    props?: Record<string, unknown>,
                  ) => setSidePanel({ id, props: props ?? {} }),
                }
              : undefined
          }
        />
      )}
    </>
  );

  return (
    <Pane ref={rootRef} className="relative flex h-full w-full flex-col">
      {floatingBar ? (
        <>
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-0 z-40 h-2"
            onPointerEnter={() => screen.setRevealed(true)}
            onClick={() => screen.setRevealed(true)}
          />
          {screen.revealed && (
            <div className="absolute inset-x-0 top-0 z-50 p-2">{toolbar}</div>
          )}
        </>
      ) : (
        toolbarSettings.position === "top" && toolbar
      )}
      <Pane
        edge={
          showToolbar && !floatingBar && toolbarSettings.position === "top"
            ? "top"
            : "none"
        }
        onPointerMove={
          floatingBar && screen.revealed
            ? () => screen.setRevealed(false)
            : undefined
        }
        className="flex min-h-0 w-full flex-1"
      >
        <div className="relative min-h-0 min-w-0 flex-1">
          {(!isDisplayReady || connectionError) && (
            <ConnectionScreen
              overlay
              status={connectionError ? "error" : "connecting"}
              host={hostName}
              message={connectingText}
              detail={detail}
              errorDetail={connectionError}
              onManualRetry={() => handleReconnect()}
              onEditHost={onEditHost}
              noAnswerAction={!!hostId && <WakeButton hostId={hostId} />}
              checkAction={<CheckButton hostId={hostId} />}
              onClose={closeTab}
            />
          )}
          {isDisplayReady && !connectionError && (
            <RecordingMark
              recording={recording}
              tabId={tabId}
              barHidden={screen.fullscreen}
            />
          )}
          <MicrophoneMark
            microphone={microphone}
            protocol={resolvedProtocol}
            config={guacConfig}
            hasToolbar={showToolbar}
            floating={floatingBar}
            tabId={tabId}
            barHidden={screen.fullscreen}
            below={!!recording}
          />
          <SessionSharing
            target={shareTarget}
            host={savedHost}
            tabId={tabId}
            barHidden={screen.fullscreen}
            leaveFullscreen={screen.toggle}
          />
          <GuacamoleDisplay
            key={token.value}
            ref={displayRef}
            connectionConfig={{
              token: token.value,
              protocol: resolvedProtocol,
              type: resolvedProtocol,
              connectionOrigin: token.origin,
              width: configuredWidth,
              rdpAutoResize: hostConfig.rdpAutoResize,
              height: configuredHeight,
              dpi: configuredDpi,
            }}
            isVisible={isVisible}
            touchMode={touchMode}
            allowUpload={canUploadToRdpDrive(
              limits.upload,
              limits.drive,
              filesystem !== null,
            )}
            onConnect={() => {
              autoReconnects.current = 0;
              setConnectionError(null);
              setIsDisplayReady(true);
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
            onDropFiles={handleDropFiles}
            onDropUnavailable={handleDropUnavailable}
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
            hostId={typeof hostId === "number" ? hostId : undefined}
            onClose={() => setSidePanel(null)}
          />
        )}
      </Pane>
      {!floatingBar && toolbarSettings.position === "bottom" && toolbar}
      <MonitorWindowViews monitors={monitorWindows} />
    </Pane>
  );
});

export default GuacamoleApp;
