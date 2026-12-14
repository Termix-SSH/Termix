import { ToolStatus } from "@/shell/frame/ToolStatus";
import { toast } from "sonner";
/* eslint-disable react-hooks/exhaustive-deps */
import React from "react";
import { ArrowUpCircle, Box } from "lucide-react";
import {
  useConnectionRetry,
  useHost,
  useTranslation,
  logActivity,
  usePluginUiPreferences,
} from "@/app-api";
import { Button } from "@/components/button";
import {
  ConnectionLogProvider,
  useConnectionLog,
} from "@/ssh/connection-log/ConnectionLogContext";
import { ConnectionScreen } from "@/components/connection/ConnectionScreen";
import {
  PanelSearch,
  PanelShell,
  Segmented,
  ViewToggle,
  type GridSize,
  RefreshButton,
} from "@/components/panel-layout";
import { PassphraseDialog } from "@/ssh/dialogs/PassphraseDialog";
import { SSHAuthDialog } from "@/ssh/dialogs/SSHAuthDialog";
import { TOTPDialog } from "@/ssh/dialogs/TOTPDialog";
import { BrowserSignInDialog } from "@/ssh/dialogs/BrowserSignInDialog";
import { useAdaptivePolling } from "@/hooks/use-adaptive-polling";
import { useTabsSafe } from "@/shell/TabContext";
import { LoadingState } from "@/components/loading-state";
import { Select2 } from "@/components/select2";
import { DockerApiError, useDockerApi, type ConnectResult } from "./docker-api";
import {
  dockerEnabled,
  stacksEnabledForHost,
  hostTitle,
  toDockerHost,
  type DockerContainer,
  type DockerHost,
  type DockerValidation,
} from "./types";
import { ContainerList } from "./components/ContainerList.tsx";
import { CompactContainerList } from "./components/CompactContainerList.tsx";
import { ContainerTable } from "./components/ContainerTable.tsx";
import { ContainerDetail } from "./components/ContainerDetail.tsx";
import { UpdatesProvider, useUpdateChecker } from "./updates";
import { StacksView } from "./stacks/StacksView.tsx";
import {
  ResourcesView,
  type ResourceSection,
} from "./resources/ResourcesView.tsx";
import { docsUrl } from "./docs";

interface DockerManagerProps {
  host?: DockerHost;
  title?: string;
  isVisible?: boolean;
  isTopbarOpen?: boolean;
  embedded?: boolean;
  /** Narrow side panel: one column list and a short toolbar. */
  compact?: boolean;
  onClose?: () => void;
  /** A container to open, by name, e.g. picked in a host tree. */
  focus?: { container?: string };
}

interface PromptState {
  kind: "totp" | "browser";
  sessionId: string;
  prompt?: string;
  isPassword?: boolean;
  url?: string;
  code?: string;
  label?: string;
}

function newSessionId(): string {
  return `docker-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}

function DockerManagerInner({
  host,
  title,
  isVisible = true,
  isTopbarOpen = true,
  embedded = false,
  compact = false,
  onClose,
  focus,
}: DockerManagerProps): React.ReactElement {
  const { t } = useTranslation();
  const docker = useDockerApi();
  const { addLog, setLogs, clearLogs } = useConnectionLog();
  const { currentTab, removeTab } = useTabsSafe();
  const { values: dockerPrefs, set: setDockerPref } = usePluginUiPreferences<{
    viewMode: "list" | "detail";
    containerLayout: "card" | "table";
    containerColumns: GridSize;
  }>();

  // The shell's host list keeps the host current after an edit; a
  // standalone window has no shell, so it keeps the host it was given.
  const liveRecord = useHost(host?.id);
  const currentHost = React.useMemo(
    () => (liveRecord ? toDockerHost(liveRecord) : host),
    [liveRecord, host],
  );
  const enabled = dockerEnabled(currentHost);

  // Stack management stays out of sight until the admin and the host both turn it on.
  const [stacksAdminOn, setStacksAdminOn] = React.useState(false);
  const [section, setSection] = React.useState<
    "current" | "manage" | ResourceSection
  >("current");
  const manageOn =
    !compact && stacksAdminOn && stacksEnabledForHost(currentHost);

  React.useEffect(() => {
    let cancelled = false;
    docker
      .stacksStatus()
      .then((status) => {
        if (!cancelled) setStacksAdminOn(status.enabled);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [docker]);

  React.useEffect(() => {
    if (!manageOn) setSection("current");
  }, [manageOn]);

  const [sessionId, setSessionId] = React.useState<string | null>(null);
  const [containers, setContainers] = React.useState<DockerContainer[]>([]);
  const containersSignatureRef = React.useRef("");
  const [selectedContainer, setSelectedContainer] = React.useState<
    string | null
  >(null);
  const [detailInitialTab, setDetailInitialTab] = React.useState<
    "logs" | "stats" | "console"
  >("logs");
  const [containerLayout, setContainerLayout] = React.useState<
    "card" | "table"
  >(dockerPrefs.containerLayout);

  const handleSetContainerLayout = React.useCallback(
    (layout: "card" | "table") => {
      setContainerLayout(layout);
      setDockerPref("containerLayout", layout);
    },
    [setDockerPref],
  );
  const [containerColumns, setContainerColumns] = React.useState<GridSize>(
    dockerPrefs.containerColumns ?? "auto",
  );
  const handleSetContainerColumns = React.useCallback(
    (columns: GridSize) => {
      setContainerColumns(columns);
      setDockerPref("containerColumns", columns);
    },
    [setDockerPref],
  );
  const [isConnecting, setIsConnecting] = React.useState(false);
  const [dockerValidation, setDockerValidation] =
    React.useState<DockerValidation | null>(null);
  const [isValidating, setIsValidating] = React.useState(false);
  // Initial view follows the interface preset; switching it afterwards is a
  // per-session choice.
  const [viewMode, setViewMode] = React.useState<"list" | "detail">(
    dockerPrefs.viewMode,
  );
  const [isLoadingContainers, setIsLoadingContainers] = React.useState(false);
  const [hasLoadedContainersOnce, setHasLoadedContainersOnce] =
    React.useState(false);
  const [prompt, setPrompt] = React.useState<PromptState | null>(null);
  const [showAuthDialog, setShowAuthDialog] = React.useState(false);
  const [showPassphrase, setShowPassphrase] = React.useState(false);
  const triedPassphraseRef = React.useRef(false);
  const [authReason, setAuthReason] = React.useState<
    "no_keyboard" | "auth_failed" | "timeout"
  >("no_keyboard");
  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState("all");
  const [retryCount, setRetryCount] = React.useState(0);

  const activityLoggedRef = React.useRef(false);

  const logDockerActivity = () => {
    if (!currentHost?.id || activityLoggedRef.current) return;
    activityLoggedRef.current = true;
    logActivity("docker", currentHost.id, hostTitle(currentHost)).catch(() => {
      activityLoggedRef.current = false;
    });
  };

  React.useEffect(() => {
    setContainers([]);
    setSelectedContainer(null);
    setSessionId(null);
    setDockerValidation(null);
    setViewMode("list");
  }, [host?.id]);

  // Opens the container a host tree asked for once the list has loaded.
  // A new focus object asks again, even for the same container.
  React.useEffect(() => {
    const name = focus?.container;
    if (!name || !hasLoadedContainersOnce) return;
    const match = containers.find(
      (container) => container.name === name || container.id === name,
    );
    if (!match) return;
    setSection("current");
    setSelectedContainer(match.id);
    setDetailInitialTab("logs");
    setViewMode("detail");
  }, [focus, hasLoadedContainersOnce]);

  const retryRef = React.useRef<ReturnType<typeof useConnectionRetry> | null>(
    null,
  );

  const validate = async (sid: string, clearAfter: boolean) => {
    setSessionId(sid);
    setIsValidating(true);
    try {
      const validation = await docker.validate(sid);
      setDockerValidation(validation);
      if (!validation.available) {
        addLog({
          type: "error",
          stage: "validation",
          message: validation.error || t("docker.error"),
          details: validation.code
            ? t("docker.errorCode", { code: validation.code })
            : undefined,
        });
        retryRef.current?.markFailed();
      } else {
        logDockerActivity();
        if (clearAfter) setTimeout(() => clearLogs(), 1000);
        retryRef.current?.markConnected();
      }
    } finally {
      setIsValidating(false);
    }
  };

  /** Acts on one step of a connect, whichever request it answered. */
  const applyConnectResult = async (
    sid: string,
    result: ConnectResult,
    clearAfter: boolean,
  ) => {
    if (result.connectionLogs) setLogs(result.connectionLogs);

    if (result.requires_browser_sign_in) {
      setPrompt({
        kind: "browser",
        sessionId: sid,
        url: result.url || "",
        code: result.code || "",
        label: result.label || "",
      });
      return;
    }
    if (result.requires_totp) {
      if (result.retry) {
        addLog({
          type: "error",
          stage: "auth",
          message: t("docker.totpVerificationFailed"),
        });
      }
      setPrompt({
        kind: "totp",
        sessionId: sid,
        prompt: result.prompt || t("docker.verificationCodePrompt"),
        isPassword: result.isPassword,
      });
      return;
    }
    if (result.status === "passphrase_required") {
      if (triedPassphraseRef.current) {
        toast.error(t("docker.incorrectPassphrase"));
      }
      setShowPassphrase(true);
      return;
    }
    if (result.status === "auth_required") {
      setAuthReason(
        result.reason === "no_keyboard" ? "no_keyboard" : "auth_failed",
      );
      setShowAuthDialog(true);
      return;
    }
    setPrompt(null);
    await validate(sid, clearAfter);
  };

  const reportFailure = (error: unknown, fallback: string) => {
    if (error instanceof DockerApiError && error.connectionLogs?.length) {
      setLogs(error.connectionLogs);
    } else {
      addLog({
        type: "error",
        stage: "connection",
        message: error instanceof Error ? error.message : fallback,
      });
    }
    retryRef.current?.markFailed();
  };

  const connect = async (credentials?: {
    userProvidedPassword?: string;
    userProvidedSshKey?: string;
    userProvidedKeyPassword?: string;
  }) => {
    if (!currentHost?.id) return;
    const sid = newSessionId();
    setIsConnecting(true);
    try {
      const result = await docker.connect(sid, currentHost.id, credentials);
      await applyConnectResult(sid, result, !credentials);
    } catch (error) {
      reportFailure(error, t("docker.connectionFailed"));
    } finally {
      setIsConnecting(false);
    }
  };

  const initializingRef = React.useRef(false);

  React.useEffect(() => {
    if (!currentHost?.id || !enabled) return;
    if (initializingRef.current || sessionId) return;
    initializingRef.current = true;
    clearLogs();
    // Cleared only when the connect settles, so a second run of this effect
    // cannot start another session and leave polling on the dropped one.
    void connect().finally(() => {
      initializingRef.current = false;
    });
  }, [currentHost?.id, enabled, retryCount]);

  React.useEffect(() => {
    if (!sessionId) return;
    return () => {
      docker.disconnect(sessionId).catch(() => {});
    };
  }, [sessionId]);

  React.useEffect(() => {
    if (!sessionId || !isVisible) return;
    const keepalive = setInterval(
      () => {
        docker.keepalive(sessionId).catch(() => {});
      },
      10 * 60 * 1000,
    );
    return () => clearInterval(keepalive);
  }, [sessionId, isVisible]);

  const refreshContainers = React.useCallback(async () => {
    if (!sessionId) return;
    try {
      setContainers(await docker.listContainers(sessionId, true));
    } catch {
      // the next poll tries again
    }
  }, [sessionId, docker]);

  React.useEffect(() => {
    setHasLoadedContainersOnce(false);
  }, [sessionId]);

  useAdaptivePolling(
    async () => {
      if (!sessionId) return;
      setIsLoadingContainers((loading) =>
        hasLoadedContainersOnce ? loading : true,
      );
      const data = await docker.listContainers(sessionId, true);
      const signature = JSON.stringify(data);
      const changed = signature !== containersSignatureRef.current;
      containersSignatureRef.current = signature;
      setContainers(data);
      setIsLoadingContainers(false);
      setHasLoadedContainersOnce(true);
      return changed;
    },
    {
      minIntervalMs: 5000,
      maxIntervalMs: 30000,
      stablePollsPerStep: 3,
    },
    !!sessionId && isVisible && !!dockerValidation?.available,
    {
      onError: () => {
        setIsLoadingContainers(false);
        setHasLoadedContainersOnce(true);
      },
    },
  );

  const updateChecker = useUpdateChecker(
    sessionId,
    isVisible && !!dockerValidation?.available,
    () => void refreshContainers(),
  );

  const handleBack = React.useCallback(() => {
    setViewMode("list");
    setSelectedContainer(null);
  }, []);

  const closeTab = () => {
    // In a side panel the current tab is the terminal, which stays open.
    if (compact) onClose?.();
    else if (currentTab !== null) removeTab(currentTab);
  };

  const handleTotpSubmit = async (code: string) => {
    if (!prompt || prompt.kind !== "totp" || !code) return;
    const sid = prompt.sessionId;
    setPrompt(null);
    setIsConnecting(true);
    try {
      await applyConnectResult(sid, await docker.answerTotp(sid, code), false);
    } catch (error) {
      reportFailure(error, t("docker.totpVerificationFailed"));
    } finally {
      setIsConnecting(false);
    }
  };

  const handleBrowserSignInContinue = async () => {
    if (!prompt || prompt.kind !== "browser") return;
    const sid = prompt.sessionId;
    setPrompt(null);
    setIsConnecting(true);
    try {
      await applyConnectResult(
        sid,
        await docker.continueBrowserSignIn(sid),
        false,
      );
    } catch (error) {
      reportFailure(error, t("docker.browserSignInFailed"));
    } finally {
      setIsConnecting(false);
    }
  };

  const handlePromptCancel = () => {
    const sid = prompt?.sessionId;
    setPrompt(null);
    setIsConnecting(false);
    if (sid) docker.disconnect(sid).catch(() => {});
    closeTab();
  };

  const handleBrowserSignInOpenUrl = () => {
    if (prompt?.url) window.open(prompt.url, "_blank", "noopener,noreferrer");
  };

  const handleAuthSubmit = async (credentials: {
    password?: string;
    sshKey?: string;
    keyPassword?: string;
  }) => {
    setShowAuthDialog(false);
    await connect({
      userProvidedPassword: credentials.password,
      userProvidedSshKey: credentials.sshKey,
      userProvidedKeyPassword: credentials.keyPassword,
    });
  };

  const handlePassphraseSubmit = async (passphrase: string) => {
    setShowPassphrase(false);
    triedPassphraseRef.current = true;
    await connect({ userProvidedKeyPassword: passphrase });
  };

  const handlePassphraseCancel = () => {
    setShowPassphrase(false);
    setIsConnecting(false);
    onClose?.();
  };

  const handleAuthCancel = () => {
    setShowAuthDialog(false);
    setIsConnecting(false);
    onClose?.();
  };

  const handleRetry = () => {
    initializingRef.current = false;
    setSessionId(null);
    setDockerValidation(null);
    clearLogs();
    setRetryCount((c) => c + 1);
  };

  const dockerConnectRetry = useConnectionRetry({
    connect: () => {
      handleRetry();
    },
    enabled: enabled && !prompt && !showAuthDialog && !showPassphrase,
    autoStart: false,
  });
  retryRef.current = dockerConnectRetry;

  // The side panel only shows containers and stacks.
  const switcher =
    manageOn || !compact ? (
      <Segmented
        value={section}
        onChange={(value) => setSection(value as typeof section)}
        options={[
          { value: "current" as const, label: t("docker.stacks.current") },
          ...(compact
            ? []
            : [
                {
                  value: "images" as const,
                  label: t("docker.resources.image.title"),
                },
                {
                  value: "volumes" as const,
                  label: t("docker.resources.volume.title"),
                },
                {
                  value: "networks" as const,
                  label: t("docker.resources.network.title"),
                },
              ]),
          ...(manageOn
            ? [{ value: "manage" as const, label: t("docker.stacks.manage") }]
            : []),
        ]}
      />
    ) : null;

  const topMarginPx = isTopbarOpen ? 74 : 16;
  const leftMarginPx = 8;
  const bottomMarginPx = 8;

  const wrapperStyle: React.CSSProperties = embedded
    ? { opacity: isVisible ? 1 : 0, height: "100%", width: "100%" }
    : {
        opacity: isVisible ? 1 : 0,
        marginLeft: leftMarginPx,
        marginRight: 17,
        marginTop: topMarginPx,
        marginBottom: bottomMarginPx,
        height: `calc(100vh - ${topMarginPx + bottomMarginPx}px)`,
      };

  const containerClass = embedded
    ? "h-full w-full text-foreground overflow-hidden bg-transparent"
    : "bg-canvas text-foreground border-2 border-edge overflow-hidden";

  if (!enabled) {
    return (
      <div style={wrapperStyle} className={`${containerClass} relative`}>
        <ConnectionScreen
          status="error"
          message={title}
          unavailable={{
            title: t("docker.notEnabled"),
            hint: t("docker.notEnabledHint"),
          }}
        />
      </div>
    );
  }

  const dialogs = (
    <>
      <TOTPDialog
        isOpen={prompt?.kind === "totp"}
        prompt={prompt?.prompt ?? ""}
        mode={prompt?.isPassword ? "password" : "totp"}
        onSubmit={handleTotpSubmit}
        onCancel={handlePromptCancel}
      />
      <BrowserSignInDialog
        isOpen={prompt?.kind === "browser"}
        label={prompt?.label ?? ""}
        url={prompt?.url ?? ""}
        code={prompt?.code ?? ""}
        onContinue={handleBrowserSignInContinue}
        onCancel={handlePromptCancel}
        onOpenUrl={handleBrowserSignInOpenUrl}
      />
      {currentHost && (
        <PassphraseDialog
          isOpen={showPassphrase}
          onSubmit={handlePassphraseSubmit}
          onCancel={handlePassphraseCancel}
          hostInfo={{
            ip: currentHost.ip,
            port: currentHost.port,
            username: currentHost.username ?? "",
            name: currentHost.name,
          }}
        />
      )}
      {currentHost && (
        <SSHAuthDialog
          isOpen={showAuthDialog}
          reason={authReason}
          onSubmit={handleAuthSubmit}
          onCancel={handleAuthCancel}
          hostInfo={{
            ip: currentHost.ip,
            port: currentHost.port,
            username: currentHost.username ?? "",
            name: currentHost.name,
          }}
        />
      )}
    </>
  );

  const hostDetail = currentHost
    ? `${currentHost.username ? currentHost.username + "@" : ""}${currentHost.ip}:${currentHost.port}`
    : undefined;

  if (isConnecting || isValidating) {
    return (
      <div style={wrapperStyle} className={`${containerClass} relative`}>
        <ConnectionScreen
          status={dockerConnectRetry.status}
          message={
            isValidating ? t("docker.validating") : t("docker.connecting")
          }
          detail={hostDetail}
          attempt={dockerConnectRetry.attempt}
          maxAttempts={dockerConnectRetry.maxAttempts}
          nextRetryInMs={dockerConnectRetry.nextRetryInMs}
          onManualRetry={dockerConnectRetry.retryNow}
        />
        {dialogs}
      </div>
    );
  }

  if (dockerValidation && !dockerValidation.available) {
    return (
      <div style={wrapperStyle} className={`${containerClass} relative`}>
        <ConnectionScreen
          status={dockerConnectRetry.status}
          message={t("docker.connecting")}
          detail={hostDetail}
          errorDetail={dockerValidation.error || t("docker.error")}
          attempt={dockerConnectRetry.attempt}
          maxAttempts={dockerConnectRetry.maxAttempts}
          nextRetryInMs={dockerConnectRetry.nextRetryInMs}
          onManualRetry={dockerConnectRetry.retryNow}
          logPosition="top"
        />
      </div>
    );
  }

  const runningCount = containers.filter(
    (container) => container.state === "running",
  ).length;
  return (
    <div style={wrapperStyle} className={`${containerClass} relative`}>
      <ToolStatus>
        {t("card.counts", {
          running: runningCount,
          stopped: containers.length - runningCount,
        })}
      </ToolStatus>
      <UpdatesProvider value={updateChecker.value}>
        <div className="h-full w-full flex flex-col flex-1 min-h-0 overflow-hidden">
          {!compact &&
          sessionId &&
          (section === "images" ||
            section === "volumes" ||
            section === "networks") ? (
            <ResourcesView
              sessionId={sessionId}
              section={section}
              switcher={switcher}
            />
          ) : manageOn && section === "manage" && sessionId && currentHost ? (
            <StacksView
              sessionId={sessionId}
              host={currentHost}
              switcher={switcher}
            />
          ) : viewMode === "detail" &&
            sessionId &&
            selectedContainer &&
            currentHost ? (
            <ContainerDetail
              sessionId={sessionId}
              containerId={selectedContainer}
              containers={containers}
              hostConfig={currentHost}
              onBack={handleBack}
              initialTab={detailInitialTab}
            />
          ) : (
            <PanelShell
              icon={<Box className="size-4" />}
              title={compact ? t("docker.manager") : title}
              status={
                dockerValidation?.version
                  ? t("docker.version", {
                      runtime:
                        dockerValidation.runtime === "podman"
                          ? "Podman"
                          : "Docker",
                      version: dockerValidation.version,
                    })
                  : t("docker.manager")
              }
              actions={
                <>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => void updateChecker.check(true)}
                    disabled={updateChecker.checking}
                    title={
                      updateChecker.available > 0
                        ? t("docker.updates.available", {
                            count: updateChecker.available,
                          })
                        : t("docker.updates.check")
                    }
                    className={
                      updateChecker.available > 0
                        ? "text-blue-400"
                        : "text-muted-foreground"
                    }
                  >
                    <ArrowUpCircle
                      className={`size-4 ${updateChecker.checking ? "animate-pulse" : ""}`}
                    />
                  </Button>
                  <RefreshButton
                    onClick={refreshContainers}
                    loading={isLoadingContainers}
                    label={t("docker.refresh")}
                  />
                </>
              }
              toolbar={
                <>
                  {switcher}
                  <PanelSearch
                    value={search}
                    onChange={setSearch}
                    placeholder={t("docker.searchPlaceholder")}
                  />
                  {compact ? (
                    <Select2
                      value={statusFilter}
                      onChange={(event) => setStatusFilter(event.target.value)}
                      aria-label={t("docker.allStatuses")}
                      className="h-8 px-2.5 text-xs"
                    >
                      <option value="all">{t("docker.allStatuses")}</option>
                      <option value="running">
                        {t("docker.stateRunning")}
                      </option>
                      <option value="paused">{t("docker.statePaused")}</option>
                      <option value="exited">{t("docker.stateExited")}</option>
                      <option value="restarting">
                        {t("docker.stateRestarting")}
                      </option>
                    </Select2>
                  ) : (
                    <Segmented
                      value={statusFilter}
                      onChange={setStatusFilter}
                      options={[
                        { value: "all", label: t("docker.allStatuses") },
                        { value: "running", label: t("docker.stateRunning") },
                        { value: "paused", label: t("docker.statePaused") },
                        { value: "exited", label: t("docker.stateExited") },
                        {
                          value: "restarting",
                          label: t("docker.stateRestarting"),
                        },
                      ]}
                    />
                  )}
                  <div
                    className={
                      compact ? "hidden" : "ml-auto flex items-center gap-2"
                    }
                  >
                    <ViewToggle
                      view={containerLayout === "table" ? "list" : "grid"}
                      onView={(next) =>
                        handleSetContainerLayout(
                          next === "list" ? "table" : "card",
                        )
                      }
                      columns={containerColumns}
                      onColumns={handleSetContainerColumns}
                    />
                  </div>
                </>
              }
              docs={compact ? undefined : docsUrl()}
            >
              {sessionId ? (
                !hasLoadedContainersOnce ? (
                  <LoadingState label={t("docker.loadingContainers")} />
                ) : compact ? (
                  <CompactContainerList
                    containers={containers}
                    sessionId={sessionId}
                    onSelectContainer={(id) => {
                      setSelectedContainer(id);
                      setDetailInitialTab("logs");
                      setViewMode("detail");
                    }}
                    onRefresh={refreshContainers}
                    search={search}
                    statusFilter={statusFilter}
                  />
                ) : containerLayout === "table" ? (
                  <ContainerTable
                    containers={containers}
                    sessionId={sessionId}
                    onSelectContainer={(id, tab) => {
                      setSelectedContainer(id);
                      setDetailInitialTab(tab ?? "logs");
                      setViewMode("detail");
                    }}
                    selectedContainerId={selectedContainer}
                    onRefresh={refreshContainers}
                    search={search}
                    statusFilter={statusFilter}
                  />
                ) : (
                  <ContainerList
                    containers={containers}
                    sessionId={sessionId}
                    columns={containerColumns}
                    onSelectContainer={(id) => {
                      setSelectedContainer(id);
                      setDetailInitialTab("logs");
                      setViewMode("detail");
                    }}
                    selectedContainerId={selectedContainer}
                    onRefresh={refreshContainers}
                    search={search}
                    statusFilter={statusFilter}
                  />
                )
              ) : null}
            </PanelShell>
          )}
        </div>
      </UpdatesProvider>
      {dialogs}
      <ConnectionScreen
        status={dockerConnectRetry.status}
        message={t("docker.connecting")}
        attempt={dockerConnectRetry.attempt}
        maxAttempts={dockerConnectRetry.maxAttempts}
        nextRetryInMs={dockerConnectRetry.nextRetryInMs}
        onManualRetry={dockerConnectRetry.retryNow}
        logPosition="top"
      />
    </div>
  );
}

export function DockerManager(props: DockerManagerProps): React.ReactElement {
  return (
    <ConnectionLogProvider>
      <DockerManagerInner {...props} />
    </ConnectionLogProvider>
  );
}
