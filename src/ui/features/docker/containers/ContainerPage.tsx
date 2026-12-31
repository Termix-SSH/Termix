import React from "react";
import { toast } from "sonner";
import {
  ContainerIcon,
  PauseIcon,
  PlayIcon,
  SyncIcon,
  TrashIcon,
} from "@/components/icons";
import { useTranslation, usePluginComponent } from "@/app-api";
import { Button } from "@/components/button";
import { SubPage } from "@/components/sub-page";
import { ToolbarSelect } from "@/components/panel-layout";
import { RowMenuButton } from "@/components/row-actions";
import { ViewTabs } from "@/components/view-tabs";
import { Pane } from "@/components/pane";
import { useIsMobile } from "@/hooks/use-mobile";
import { getErrorMessage } from "@/lib/error-message";
import { RESTART_POLICIES, type RestartPolicy } from "@/types/docker-create";
import type { DockerContainer, DockerHost } from "../types";
import { useDockerApi } from "../docker-api";
import { RollbackBand } from "../rollback";
import { useCanChange } from "../can-change";
import { type Rollbacks } from "@/features/docker/use-rollbacks";
import { ConsoleTerminal } from "../components/ConsoleTerminal";
import {
  CONTAINER_FILES,
  ContainerFilesView,
} from "../files/ContainerFilesView";
import { ContainerStats } from "../components/ContainerStats";
import { LogViewer } from "../components/LogViewer";
import type { ContainerPageTab } from "../types";
import {
  containerName,
  useContainerActions,
  type ContainerAction,
} from "./use-container-actions";
import { ContainerStateBadge } from "./ContainerStateBadge";

const ContainerDetailsView = React.lazy(() =>
  import("./ContainerDetailsView").then((m) => ({
    default: m.ContainerDetailsView,
  })),
);

/** The restart policy of a container, changed as soon as it is picked. */
function RestartSelect({
  sessionId,
  containerId,
}: {
  sessionId: string;
  containerId: string;
}) {
  const { t } = useTranslation();
  const docker = useDockerApi();
  const [policy, setPolicy] = React.useState<RestartPolicy | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    setPolicy(null);
    docker
      .containerDetails(sessionId, containerId)
      .then((details) => {
        const name = details.HostConfig?.RestartPolicy?.Name;
        if (!cancelled) {
          setPolicy(RESTART_POLICIES.find((value) => value === name) ?? "no");
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [docker, sessionId, containerId]);

  const change = async (next: RestartPolicy) => {
    const before = policy;
    setPolicy(next);
    try {
      await docker.setRestartPolicy(sessionId, containerId, next);
      toast.success(t("docker.restartPolicy.changed"));
    } catch (error) {
      setPolicy(before);
      toast.error(getErrorMessage(error, t("docker.restartPolicy.failed")));
    }
  };

  if (!policy) return null;
  return (
    <ToolbarSelect
      label={t("docker.restartPolicy.label")}
      value={policy}
      onChange={(next) => void change(next as RestartPolicy)}
      options={RESTART_POLICIES.map((value) => ({
        value,
        label: t(`docker.restartPolicy.${value}`),
      }))}
    />
  );
}

/** Start, stop and the rest, above an open container. */
function ContainerPageActions({
  container,
  busy,
  run,
  onBack,
  onDuplicate,
}: {
  container: DockerContainer;
  busy: ContainerAction | undefined;
  run: ReturnType<typeof useContainerActions>["run"];
  onBack: () => void;
  onDuplicate?: (container: DockerContainer) => void;
}) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const running = container.state === "running";
  const paused = container.state === "paused";
  const restart = {
    id: "restart",
    label: t("docker.restart"),
    icon: <SyncIcon />,
    disabled: !!busy || !running,
    onSelect: () => void run(container, "restart"),
  };
  const duplicate = onDuplicate && {
    id: "duplicate",
    label: t("docker.duplicate"),
    icon: <ContainerIcon />,
    onSelect: () => onDuplicate(container),
  };

  return (
    <>
      <Button
        disabled={!!busy || paused}
        busy={busy === "start" || busy === "stop"}
        onClick={() => void run(container, running ? "stop" : "start")}
      >
        {running ? t("docker.stop") : t("docker.start")}
      </Button>
      {!isMobile && (
        <Button
          disabled={restart.disabled}
          busy={busy === "restart"}
          onClick={restart.onSelect}
        >
          {t("docker.restart")}
        </Button>
      )}
      <RowMenuButton
        actions={[
          ...(isMobile ? [restart] : []),
          {
            id: paused ? "unpause" : "pause",
            label: paused ? t("docker.resume") : t("docker.pause"),
            icon: paused ? <PlayIcon /> : <PauseIcon />,
            disabled: !!busy || (!running && !paused),
            onSelect: () => void run(container, paused ? "unpause" : "pause"),
          },
          ...(duplicate ? [duplicate] : []),
          {
            id: "remove",
            label: t("docker.remove"),
            icon: <TrashIcon />,
            danger: true,
            separator: true,
            disabled: !!busy,
            onSelect: () =>
              void run(container, "remove").then((ok) => ok && onBack()),
          },
        ]}
      />
    </>
  );
}

/** One container: its logs, stats and shell, with the actions on top. */
export function ContainerPage({
  sessionId,
  container,
  host,
  tab,
  onTab,
  onBack,
  onRefresh,
  onDuplicate,
  rollbacks,
  canRestartPolicy,
  canBrowse,
  isVisible,
}: {
  /** False on hosts whose containers can't be browsed, like Windows. */
  canBrowse: boolean;
  isVisible: boolean;
  rollbacks: Rollbacks;
  /** False where the runtime can't change it, like an old Podman. */
  canRestartPolicy: boolean;
  sessionId: string;
  container: DockerContainer | undefined;
  host: DockerHost;
  tab: ContainerPageTab;
  onTab: (tab: ContainerPageTab) => void;
  onBack: () => void;
  onRefresh: () => void;
  /** Missing where the host can't make containers. */
  onDuplicate?: (container: DockerContainer) => void;
}) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const { run, busy } = useContainerActions(sessionId, onRefresh);
  const files = usePluginComponent(CONTAINER_FILES);
  const canChange = useCanChange();

  if (!container) {
    return (
      <SubPage onBack={onBack} title={t("docker.containerNotFound")}>
        {null}
      </SubPage>
    );
  }

  const name = containerName(container);
  const pages: { id: ContainerPageTab; label: string }[] = [
    { id: "logs", label: t("docker.logs") },
    { id: "stats", label: t("docker.stats") },
    { id: "console", label: t("docker.consoleTab") },
    ...(files && canBrowse
      ? [{ id: "files" as const, label: t("docker.files.tab") }]
      : []),
    { id: "details", label: t("docker.resources.inspect") },
  ];

  return (
    <SubPage
      onBack={onBack}
      title={name}
      scroll={false}
      status={<ContainerStateBadge state={container.state} />}
      actions={
        canChange && (
          <ContainerPageActions
            container={container}
            busy={busy[container.id]}
            run={run}
            onBack={onBack}
            onDuplicate={onDuplicate}
          />
        )
      }
      toolbar={
        <>
          {isMobile ? (
            <ToolbarSelect
              label={t("docker.view")}
              value={tab}
              onChange={onTab}
              options={pages.map((page) => ({
                value: page.id,
                label: page.label,
              }))}
            />
          ) : (
            <ViewTabs label={name} value={tab} onChange={onTab} tabs={pages} />
          )}
          {canRestartPolicy && canChange && (
            <span className="ms-auto">
              <RestartSelect sessionId={sessionId} containerId={container.id} />
            </span>
          )}
        </>
      }
    >
      <RollbackBand name={name} rollbacks={rollbacks} />
      <Pane
        // Under the band the content needs its own line.
        edge={rollbacks.of(name) ? "top" : "none"}
        className="flex min-h-0 flex-1 flex-col"
      >
        {tab === "logs" && (
          <LogViewer
            sessionId={sessionId}
            containerId={container.id}
            containerName={name}
          />
        )}
        {tab === "stats" && (
          <ContainerStats
            sessionId={sessionId}
            containerId={container.id}
            containerName={name}
            containerState={container.state}
          />
        )}
        {tab === "console" && (
          <ConsoleTerminal
            containerId={container.id}
            containerName={name}
            containerState={container.state}
            hostConfig={host}
          />
        )}
        {tab === "files" && (
          <ContainerFilesView
            key={container.id}
            dockerSessionId={sessionId}
            kind="container"
            target={container.id}
            name={name}
            hostAddress={host.ip}
            isVisible={isVisible}
          />
        )}
        {tab === "details" && (
          <React.Suspense fallback={null}>
            <ContainerDetailsView
              sessionId={sessionId}
              containerId={container.id}
              containerState={container.state}
            />
          </React.Suspense>
        )}
      </Pane>
    </SubPage>
  );
}
