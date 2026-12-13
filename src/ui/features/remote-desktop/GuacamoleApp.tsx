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
  getGuacdStatus,
  remoteByDefault,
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
import { Button } from "@/components/button";
import {
  ConnectionLogProvider,
  useConnectionLog,
} from "@/ssh/connection-log/ConnectionLogContext";
import { ConnectionScreen } from "@/components/connection/ConnectionScreen";
import { Input } from "@/components/input";
import { PanePrompt } from "@/components/surface/surface-scope";
import { PasswordInput } from "@/components/password-input";
import { isElectron } from "@/lib/electron";
import { remoteServerUrl as linkedServerUrl } from "@/plugin-host/desktop";
import {
  resolveConnectionOrigin,
  type ConnectionOrigin,
} from "@/lib/connection-origin";
import type { GuacamoleConfig } from "./guacamole-config";
import {
  errorMessage,
  PLUGIN_ID,
  hostRemoteOptions,
  type Protocol,
  rdpDomain,
  type RemoteHostLogin,
} from "./host-remote";
import { GuacamoleToolbar } from "./GuacamoleToolbar.tsx";
import {
  DEFAULT_TOOLBAR_SETTINGS,
  readToolbarValues,
  type ToolbarSettings,
} from "./toolbar-settings.ts";
import { GuacamoleFileBrowser } from "./GuacamoleFileBrowser.tsx";
import { RemoteSidePanel, type RemoteSidePanelState } from "./RemoteSidePanel";
import { describeUploadError } from "./guacamole-filesystem.ts";
import { canUploadToRdpDrive } from "./guacamole-file-drop.ts";
import { needsRdpCredentialPrompt } from "./rdp-credential-prompt";
import { MAX_AUTO_RECONNECTS } from "./tunnel-watch";

interface GuacamoleAppProps {
  hostId?: string;
  tabId?: string;
  protocol?: "rdp" | "vnc" | "ard" | "telnet";
  isVisible?: boolean;
  /** A quick-connect host: never saved, so the token is minted from its fields. */
  quickConnectHost?: GuacamoleQuickHost;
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
}

export type GuacamoleQuickHost = GuacamoleHostConfig;

function savedHostConfig(
  host: RemoteHostLogin,
  protocol: Protocol | undefined,
): GuacamoleHostConfig {
  const options = hostRemoteOptions(host);
  return {
    name: host.name ?? undefined,
    ip: host.ip ?? "",
    connectionType:
      protocol ??
      (options.enableRdp
        ? "rdp"
        : options.enableVnc
          ? "vnc"
          : options.enableArd
            ? "ard"
            : "telnet"),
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
    { hostId, tabId, protocol, isVisible = true, quickConnectHost },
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

    if (loading) {
      return (
        <div className="relative w-full h-full">
          <ConnectionScreen status="connecting" message={t("common.loading")} />
        </div>
      );
    }

    if (!hostConfig || !hostId) {
      return (
        <div className="relative w-full h-full">
          <ConnectionScreen
            status="error"
            unavailable={{ title: t("remoteDesktop.hostNotFound") }}
          />
        </div>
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
  protocol?: "rdp" | "vnc" | "ard" | "telnet";
  isVisible: boolean;
}

const GuacamoleAppInner = React.forwardRef<
  GuacamoleAppHandle,
  GuacamoleAppInnerProps
>(function GuacamoleAppInner(
  { hostId, hostConfig, hostName, tabId, protocol, isVisible },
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
  // guacd sessions have no switch; the built-in engine says so on connect.
  const [viewOnlySupported, setViewOnlySupported] = useState(false);
  const [sidePanel, setSidePanel] = useState<RemoteSidePanelState | null>(null);
  const [pendingUploads, setPendingUploads] = useState<File[]>([]);

  const guacConfig = hostConfig.guacamoleConfig ?? {};
  const allowUpload = guacConfig.disableUpload !== true;
  const allowDownload = guacConfig.disableDownload !== true;

  // Prefer the browsable filesystem's current directory. guacd may expose the
  // RDP drive only through the connection-level file stream, in which case the
  // standard direct upload still lands in the redirected drive.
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
        allowUpload
          ? "remoteDesktop.files.driveUnavailable"
          : "remoteDesktop.files.uploadDisabled",
      ),
    );
  }, [allowUpload, t]);

  const resolvedProtocolForConnect = (protocol ??
    hostConfig.connectionType ??
    "rdp") as "rdp" | "vnc" | "ard" | "telnet";
  const needsCredentialPrompt = needsRdpCredentialPrompt({
    protocol: resolvedProtocolForConnect,
    rdpAuthType: hostConfig.rdpAuthType,
    authOverrides: hostConfig.authOverrides,
  });

  const [promptedCredentials, setPromptedCredentials] = useState<{
    username: string;
    password: string;
    domain: string;
  } | null>(null);
  const [promptOpen, setPromptOpen] = useState(needsCredentialPrompt);
  const [promptUsername, setPromptUsername] = useState("");
  const [promptPassword, setPromptPassword] = useState("");
  const [promptDomain, setPromptDomain] = useState(hostConfig.domain ?? "");

  // Assigned below, once handleReconnect exists; the shell's tab refresh calls it.
  const reconnectRef = useRef<() => void>(() => {});

  useImperativeHandle(ref, () => ({
    disconnect: () => displayRef.current?.disconnect(),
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

    // Outside Electron there is only one backend, so the origin is moot and
    // the API layer ignores it; inside, it decides which backend mints the
    // token and therefore has to match the one the session will run on.
    let resolvedOrigin: ConnectionOrigin = "local";

    if (isElectron()) {
      const defaultRemote = await remoteByDefault();
      resolvedOrigin = await resolveConnectionOrigin(
        { connectionOrigin: hostConfig.connectionOrigin },
        { defaultRemote },
      );
      if (resolvedOrigin === "remote" && !(await linkedServerUrl())) {
        if (hostConfig.connectionOrigin === "remote" || defaultRemote) {
          throw new Error(t("errors.remoteServerRequired"));
        }
        resolvedOrigin = "local";
      }
      if (stale()) return false;
    }

    addLog({
      type: "info",
      stage: "guac_guacd",
      message: t("remoteDesktop.checkingGuacd"),
    });
    const status = await getGuacdStatus(resolvedOrigin, {
      hostId,
      protocol: resolvedProtocolForConnect,
      syncId: hostConfig.syncId,
    });
    if (stale()) return false;
    if (status.enabled === false) {
      throw new Error(t("remoteDesktop.disabled"));
    }
    if (status.guacd.status !== "connected") {
      throw new Error(t("remoteDesktop.guacdUnavailable"));
    }

    addLog({
      type: "info",
      stage: "guac_token",
      message: t("remoteDesktop.requestingToken", {
        type: resolvedProtocolForConnect.toUpperCase(),
      }),
    });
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
              password: hostConfig.password,
              credentialId: hostConfig.credentialId,
              viewOnly: hostConfig.viewOnly,
              domain: hostConfig.domain,
              ignoreCert: true,
              guacamoleConfig: hostConfig.guacamoleConfig,
            },
            resolvedOrigin,
          )
        : await getGuacamoleTokenFromHost(
            hostId,
            resolvedOrigin,
            protocol,
            promptedCredentials ?? undefined,
            hostConfig.syncId,
            tabId,
          );
    if (stale()) return false;
    if (result) {
      setSessionLookup(
        result.termixConnectId
          ? { id: result.termixConnectId, origin: resolvedOrigin }
          : null,
      );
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
    addLog,
    t,
  ]);

  const tokenRetry = useConnectionRetry({
    connect: async () => {
      const run = tokenRunRef.current + 1;
      try {
        if (await fetchToken()) tokenRetryRef.current.markConnected();
      } catch (err: unknown) {
        if (run !== tokenRunRef.current) return;
        const message = errorMessage(err, t("remoteDesktop.failedToConnect"));
        setError(message || t("remoteDesktop.failedToConnect"));
        addLog({ type: "error", stage: "error", message });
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hostId, protocol, needsCredentialPrompt, promptedCredentials]);

  const handleReconnect = useCallback(() => {
    setConnectionError(null);
    setError(null);
    setToken(null);
    setIsDisplayReady(false);
    if (needsCredentialPrompt) {
      setPromptedCredentials(null);
      setPromptUsername("");
      setPromptPassword("");
      setPromptDomain(hostConfig.domain ?? "");
      setPromptOpen(true);
      return;
    }
    clearLogs();
    tokenRetryRef.current.reset();
    tokenRetryRef.current.retryNow();
  }, [needsCredentialPrompt, hostConfig.domain, clearLogs]);

  reconnectRef.current = handleReconnect;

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

  const hostDetail = [hostConfig.username, hostConfig.ip]
    .filter(Boolean)
    .join("@");

  if (promptOpen) {
    return (
      <div className="relative w-full h-full">
        <PanePrompt
          open
          title={t("remoteDesktop.credentialPromptTitle")}
          description={t("remoteDesktop.credentialPromptDescription")}
          onCancel={() => setPromptOpen(false)}
        >
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              setPromptedCredentials({
                username: promptUsername,
                password: promptPassword,
                domain: promptDomain,
              });
              setPromptOpen(false);
            }}
          >
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-semibold">
                {t("hosts.guac.username")}
              </label>
              <Input
                autoFocus
                placeholder="Administrator"
                value={promptUsername}
                onChange={(e) => setPromptUsername(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-semibold">
                {t("hosts.guac.domain")}
              </label>
              <Input
                placeholder="WORKGROUP"
                value={promptDomain}
                onChange={(e) => setPromptDomain(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-semibold">
                {t("hosts.guac.password")}
              </label>
              <PasswordInput
                className="h-8 text-xs pr-8"
                placeholder="••••••••"
                value={promptPassword}
                onChange={(e) => setPromptPassword(e.target.value)}
              />
            </div>
            <div className="flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setPromptOpen(false)}
              >
                {t("common.cancel")}
              </Button>
              <Button type="submit" variant="outline">
                {t("remoteDesktop.connect")}
              </Button>
            </div>
          </form>
        </PanePrompt>
      </div>
    );
  }

  if (error || !token) {
    return (
      <div className="relative w-full h-full">
        <ConnectionScreen
          status={error ? tokenRetry.status : "connecting"}
          message={t("remoteDesktop.connecting", {
            type: (
              protocol ||
              hostConfig.connectionType ||
              "remote"
            ).toUpperCase(),
          })}
          detail={hostDetail}
          errorDetail={error}
          attempt={tokenRetry.attempt}
          maxAttempts={tokenRetry.maxAttempts}
          nextRetryInMs={tokenRetry.nextRetryInMs}
          onManualRetry={() => {
            setAccessTab(null);
            handleReconnect();
          }}
          extraActions={
            accessTab ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  tabsApi.openSingletonTab(accessTab, { data: { hostId } })
                }
              >
                {t(
                  accessVerify
                    ? "remoteDesktop.verifyAccess"
                    : "remoteDesktop.requestAccess",
                )}
              </Button>
            ) : undefined
          }
        />
      </div>
    );
  }

  const resolvedProtocol = resolvedProtocolForConnect;
  const configuredDpi = readConfiguredDimension(guacConfig.dpi);
  const configuredWidth = readConfiguredDimension(guacConfig.width);
  const configuredHeight = readConfiguredDimension(guacConfig.height);

  const toolbarSettings = hostConfig.toolbar ?? DEFAULT_TOOLBAR_SETTINGS;
  const showToolbar = hostConfig.showToolbar !== false;
  const toolbar = (
    <>
      {showToolbar && (
        <GuacamoleToolbar
          displayRef={displayRef}
          protocol={resolvedProtocol}
          touchMode={touchMode}
          hasFilesystem={filesystem !== null}
          fileBrowserOpen={fileBrowserOpen}
          onToggleFileBrowser={() => setFileBrowserOpen((open) => !open)}
          viewOnly={viewOnly}
          onToggleViewOnly={
            viewOnlySupported
              ? () => displayRef.current?.setViewOnly(!viewOnly)
              : undefined
          }
          onTouchModeChange={handleTouchModeChange}
          zoom={displayZoom}
          settings={toolbarSettings}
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
    <div className="flex h-full w-full flex-col">
      {toolbarSettings.position === "top" && toolbar}
      <div className="flex min-h-0 w-full flex-1">
        <div className="relative min-h-0 min-w-0 flex-1">
          {(!isDisplayReady || connectionError) && (
            <ConnectionScreen
              status={connectionError ? "disconnected" : "connecting"}
              message={t("remoteDesktop.connecting", {
                type: resolvedProtocol.toUpperCase(),
              })}
              detail={hostDetail}
              errorDetail={connectionError}
              onManualRetry={handleReconnect}
              className="z-50"
            />
          )}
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
              allowUpload,
              guacConfig.enableDrive === true,
              filesystem !== null,
            )}
            onConnect={() => {
              autoReconnects.current = 0;
              setIsDisplayReady(true);
            }}
            onViewOnlyChange={(on) => {
              setViewOnlySupported(true);
              setViewOnly(on);
            }}
            onLost={handleLost}
            onError={(err) => {
              setConnectionError(err);
              addLog({ type: "error", stage: "error", message: err });
            }}
            onStageChange={(stage) => {
              const type = resolvedProtocol.toUpperCase();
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
          {filesystem && fileBrowserOpen && (
            <GuacamoleFileBrowser
              filesystem={filesystem}
              allowUpload={allowUpload}
              allowDownload={allowDownload}
              pendingUploads={pendingUploads}
              onPendingUploadsHandled={() => setPendingUploads([])}
              onClose={() => setFileBrowserOpen(false)}
            />
          )}
        </div>
        {sidePanel && (
          <RemoteSidePanel
            panel={sidePanel}
            hostId={typeof hostId === "number" ? hostId : undefined}
            onClose={() => setSidePanel(null)}
          />
        )}
      </div>
      {toolbarSettings.position === "bottom" && toolbar}
    </div>
  );
});

export default GuacamoleApp;
