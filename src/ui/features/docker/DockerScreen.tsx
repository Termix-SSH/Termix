import React from "react";
import { CarefulHostContext } from "@/components/surface/careful-confirm";
import { WakeButton } from "@/features/wake-on-lan/WakeButton";
import { CheckButton } from "@/hosts/check/CheckButton";
import { useHost, useTabs, useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { ConnectionScreen } from "@/components/connection/ConnectionScreen";
import { useAdaptivePolling } from "@/hooks/use-adaptive-polling";
import { ToolStatus } from "@/shell/frame/ToolStatus";
import { ConnectionLogProvider } from "@/components/connection/ConnectionLogContext";
import { BrowserSignInDialog } from "@/ssh/dialogs/BrowserSignInDialog";
import { PassphraseDialog } from "@/ssh/dialogs/PassphraseDialog";
import { ConnectVerifyPrompt } from "@/auth/StepUpPrompt";
import { SSHAuthDialog } from "@/ssh/dialogs/SSHAuthDialog";
import { TOTPDialog } from "@/ssh/dialogs/TOTPDialog";
import { useDockerApi } from "./docker-api";
import { DockerViews, type DockerView } from "./DockerViews";
import { ContainerPage } from "./containers/ContainerPage";
import {
  ContainersView,
  type ContainerPageTab,
} from "./containers/ContainersView";
import { ResourcesView } from "./resources/ResourcesView";
import { SubPage } from "@/components/sub-page";
import { ContainerFilesView } from "./files/ContainerFilesView";
import { useBrowse } from "./files/use-browse";
import { useRollbacks } from "@/features/docker/use-rollbacks";
import { DockerVisibleContext } from "./use-docker-polling";
import { StacksView } from "./stacks/StacksView";
import {
  dockerEnabled,
  stacksEnabledForHost,
  toDockerHost,
  type DockerContainer,
  type DockerHost,
  type DockerValidation,
} from "./types";
import { UpdatesProvider } from "./updates";
import { useUpdateChecker } from "@/features/docker/use-updates";
import {
  useDockerConnection,
  type DockerConnection,
} from "./use-docker-connection";

const CreateContainerPage = React.lazy(() =>
  import("./create/CreateContainerPage").then((m) => ({
    default: m.CreateContainerPage,
  })),
);
const DiskView = React.lazy(() =>
  import("./disk/DiskView").then((m) => ({ default: m.DiskView })),
);

export interface DockerScreenProps {
  host?: DockerHost;
  isVisible?: boolean;
  onClose?: () => void;
  /** Opens the host editor from the connection screen. */
  onEditHost?: () => void;
  onOpenTerminal?: () => void;
  /** A container to open, by name, like one picked in a host tree. */
  focus?: { container?: string };
}

const UNAVAILABLE: Record<string, string> = {
  NOT_INSTALLED: "notInstalled",
  PERMISSION_DENIED: "noRights",
  SUDO_FAILED: "sudoFailed",
  DAEMON_NOT_RUNNING: "notRunning",
  DOCKER_DISABLED: "disabled",
};

/** Says why Docker can't be used and offers the way forward. */
function unavailableText(
  validation: DockerValidation,
  t: (key: string) => string,
) {
  const key = UNAVAILABLE[validation.code ?? ""];
  if (!key) {
    return {
      title: t("docker.unavailable.title"),
      hint: validation.error || t("docker.error"),
    };
  }
  return {
    title: t(`docker.unavailable.${key}.title`),
    hint: t(`docker.unavailable.${key}.hint`),
  };
}

function Prompts({
  connection,
  host,
}: {
  connection: DockerConnection;
  host: DockerHost;
}) {
  const hostInfo = {
    ip: host.ip,
    port: host.port,
    username: host.username ?? "",
    name: host.name,
  };
  const { prompt } = connection;
  return (
    <>
      <TOTPDialog
        isOpen={prompt?.kind === "totp"}
        prompt={prompt?.prompt ?? ""}
        mode={prompt?.isPassword ? "password" : "totp"}
        onSubmit={(code) => void connection.submitTotp(code)}
        onCancel={connection.cancel}
      />
      <BrowserSignInDialog
        isOpen={prompt?.kind === "browser"}
        label={prompt?.label ?? ""}
        url={prompt?.url ?? ""}
        code={prompt?.code ?? ""}
        onContinue={() => void connection.continueBrowser()}
        onCancel={connection.cancel}
        onOpenUrl={connection.openBrowserUrl}
      />
      <PassphraseDialog
        isOpen={connection.askPassphrase}
        onSubmit={(passphrase) => void connection.submitPassphrase(passphrase)}
        onCancel={connection.cancel}
        hostInfo={hostInfo}
      />
      {connection.askFactor && (
        <ConnectVerifyPrompt
          onVerified={connection.factorVerified}
          onCancel={connection.cancel}
        />
      )}
      <SSHAuthDialog
        isOpen={connection.auth !== null}
        reason={connection.auth ?? "no_keyboard"}
        onSubmit={(credentials) => void connection.submitAuth(credentials)}
        onCancel={connection.cancel}
        hostInfo={hostInfo}
      />
    </>
  );
}

function DockerScreenInner({
  host,
  isVisible = true,
  onClose,
  onEditHost,
  onOpenTerminal,
  focus,
}: DockerScreenProps): React.ReactElement {
  const { t } = useTranslation();
  const docker = useDockerApi();
  const tabs = useTabs();
  // The shell keeps the host current after an edit. A standalone window has
  // no shell, so it keeps the host it was given.
  const record = useHost(host?.id);
  const current = React.useMemo(
    () => (record ? toDockerHost(record) : host),
    [record, host],
  );
  const enabled = dockerEnabled(current);
  const connection = useDockerConnection({
    host: current,
    enabled,
    isVisible,
    onGiveUp: () => onClose?.(),
  });
  const { sessionId, validation } = connection;
  const ready = !!sessionId && !!validation?.available;

  const [stacksAdminOn, setStacksAdminOn] = React.useState(false);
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
  const stacksOn = stacksAdminOn && stacksEnabledForHost(current);

  const [view, setView] = React.useState<DockerView>("containers");
  React.useEffect(() => {
    if (!stacksOn && view === "stacks") setView("containers");
  }, [stacksOn, view]);
  const [open, setOpen] = React.useState<{
    id: string;
    name: string;
    tab: ContainerPageTab;
  } | null>(null);
  const [creating, setCreating] = React.useState<{
    image?: string;
    copyOf?: string;
  } | null>(null);

  const hostId = current?.id;
  const [containers, setContainers] = React.useState<DockerContainer[]>([]);
  const [loaded, setLoaded] = React.useState(false);
  const signature = React.useRef("");
  React.useEffect(() => {
    setContainers([]);
    setLoaded(false);
    setOpen(null);
    setCreating(null);
    signature.current = "";
  }, [hostId]);

  const load = React.useCallback(async () => {
    if (!sessionId) return false;
    try {
      const data = await docker.listContainers(sessionId, true);
      const next = JSON.stringify(data);
      const changed = next !== signature.current;
      signature.current = next;
      setContainers(data);
      return changed;
    } finally {
      setLoaded(true);
    }
  }, [docker, sessionId]);

  useAdaptivePolling(
    load,
    { minIntervalMs: 5000, maxIntervalMs: 30000, stablePollsPerStep: 3 },
    ready && isVisible,
  );
  const refresh = React.useCallback(() => void load().catch(() => {}), [load]);
  // An update or going back changes what is kept, so both are read again.
  const reloadRollbacks = React.useRef(() => {});
  const changed = React.useCallback(() => {
    refresh();
    reloadRollbacks.current();
  }, [refresh]);
  const rollbacks = useRollbacks(
    sessionId,
    ready && isVisible,
    refresh,
    hostId,
  );
  reloadRollbacks.current = rollbacks.reload;
  const updates = useUpdateChecker(
    sessionId,
    ready && isVisible,
    changed,
    hostId,
  );
  const features = validation?.features;

  const files = useBrowse(sessionId ?? null, !!features?.create);

  // Opens the container a host tree asked for once the list has loaded.
  // A new focus object asks again, even for the same container.
  React.useEffect(() => {
    const name = focus?.container;
    if (!name || !loaded) return;
    const match = containers.find(
      (container) => container.name === name || container.id === name,
    );
    if (!match) return;
    setView("containers");
    setOpen({ id: match.id, name: match.name, tab: "logs" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- opens once per focus, not on each list refresh
  }, [focus, loaded]);

  if (!current || !enabled) {
    return (
      <ConnectionScreen
        status="error"
        unavailable={{
          title: t("docker.notEnabled"),
          hint: t("docker.notEnabledHint"),
        }}
      />
    );
  }

  const prompts = <Prompts connection={connection} host={current} />;
  const target = `${current.username ? `${current.username}@` : ""}${current.ip}:${current.port}`;

  if (validation && !validation.available) {
    const text = unavailableText(validation, t);
    return (
      <ConnectionScreen
        status="error"
        message={target}
        unavailable={{
          ...text,
          action: (
            <>
              <Button variant="primary" onClick={connection.reconnect}>
                {t("docker.unavailable.checkAgain")}
              </Button>
              {record && (
                <Button
                  onClick={() =>
                    tabs.openTab(record, "host-edit", {
                      data: { group: "docker" },
                    })
                  }
                >
                  {t("docker.unavailable.settings")}
                </Button>
              )}
            </>
          ),
        }}
      />
    );
  }

  if (!ready) {
    const retry = connection.retry;
    return (
      <>
        <ConnectionScreen
          status={connection.busy ? "connecting" : retry.status}
          message={
            connection.validating
              ? t("docker.validating")
              : t("docker.connecting")
          }
          host={current.name || current.ip}
          detail={target}
          attempt={retry.attempt}
          maxAttempts={retry.maxAttempts}
          nextRetryInMs={retry.nextRetryInMs}
          onManualRetry={retry.retryNow}
          onEditHost={onEditHost}
          onOpenTerminal={onOpenTerminal}
          noAnswerAction={<WakeButton hostId={current.id} />}
          checkAction={<CheckButton hostId={current.id} />}
          onClose={onClose ?? undefined}
        />
        {prompts}
      </>
    );
  }

  const running = containers.filter((c) => c.state === "running").length;
  const viewTabs = (
    <DockerViews
      value={view}
      onChange={(next) => {
        setView(next);
        setOpen(null);
        files.close();
      }}
      stacks={stacksOn}
      disk={!!features?.diskUse}
    />
  );
  // An update or going back makes the container again under a new id.
  const openContainer = open
    ? (containers.find((container) => container.id === open.id) ??
      containers.find((container) => container.name === open.name))
    : undefined;
  const create = features?.create
    ? (image?: string) => setCreating({ image })
    : undefined;
  const duplicate = features?.create
    ? (container: DockerContainer) => setCreating({ copyOf: container.id })
    : undefined;

  return (
    <DockerVisibleContext.Provider value={isVisible}>
      <CarefulHostContext.Provider value={current.id}>
        <div className="flex h-full min-h-0 w-full min-w-0 flex-col">
          <ToolStatus>
            {validation?.version
              ? `${t("card.counts", { running, stopped: containers.length - running })} | ${t(
                  "docker.version",
                  {
                    runtime:
                      validation.runtime === "podman" ? "Podman" : "Docker",
                    version: validation.version,
                  },
                )}`
              : t("card.counts", {
                  running,
                  stopped: containers.length - running,
                })}
          </ToolStatus>
          <UpdatesProvider value={updates.value}>
            {creating ? (
              <React.Suspense fallback={null}>
                <CreateContainerPage
                  sessionId={sessionId}
                  runtime={validation?.runtime ?? "docker"}
                  image={creating.image}
                  copyOf={creating.copyOf}
                  onCancel={() => setCreating(null)}
                  onDone={() => {
                    setCreating(null);
                    setOpen(null);
                    setView("containers");
                    refresh();
                  }}
                />
              </React.Suspense>
            ) : view === "containers" && open ? (
              <ContainerPage
                sessionId={sessionId}
                container={openContainer}
                host={current}
                tab={open.tab}
                onTab={(tab) => setOpen({ ...open, tab })}
                onBack={() => setOpen(null)}
                onRefresh={refresh}
                onDuplicate={duplicate}
                rollbacks={rollbacks}
                canRestartPolicy={!!features?.restartPolicy}
                canBrowse={!!features?.create}
                isVisible={isVisible}
              />
            ) : view === "containers" ? (
              <ContainersView
                nav={viewTabs}
                sessionId={sessionId}
                containers={containers}
                loaded={loaded}
                onRefresh={refresh}
                onOpen={(container, tab) =>
                  setOpen({ id: container.id, name: container.name, tab })
                }
                onCreate={create}
                onDuplicate={duplicate}
                rollbacks={rollbacks}
                canBrowse={!!files.browse}
              />
            ) : view === "stacks" ? (
              <StacksView sessionId={sessionId} host={current} nav={viewTabs} />
            ) : view === "disk" ? (
              <React.Suspense fallback={null}>
                <DiskView sessionId={sessionId} nav={viewTabs} />
              </React.Suspense>
            ) : files.browsed ? (
              <SubPage
                onBack={files.close}
                title={files.browsed.name}
                scroll={false}
              >
                <ContainerFilesView
                  dockerSessionId={sessionId}
                  kind={files.browsed.kind}
                  target={files.browsed.name}
                  name={files.browsed.name}
                  hostAddress={current.ip}
                  isVisible={isVisible}
                />
              </SubPage>
            ) : (
              <ResourcesView
                key={view}
                sessionId={sessionId}
                section={view}
                nav={viewTabs}
                onCreateContainer={create}
                onBrowse={
                  files.browse && view !== "networks"
                    ? (name) =>
                        void files.browse!({
                          kind: view === "volumes" ? "volume" : "image",
                          name,
                        })
                    : undefined
                }
              />
            )}
          </UpdatesProvider>
          {prompts}
        </div>
      </CarefulHostContext.Provider>
    </DockerVisibleContext.Provider>
  );
}

/** The Docker tool of a host: containers, stacks, images, volumes, networks. */
export function DockerScreen(props: DockerScreenProps): React.ReactElement {
  return (
    <ConnectionLogProvider>
      <DockerScreenInner {...props} />
    </ConnectionLogProvider>
  );
}
