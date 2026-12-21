import React from "react";
import { PauseIcon, PlayIcon, SyncIcon, TrashIcon } from "@/components/icons";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { SubPage } from "@/components/sub-page";
import { ToolbarSelect } from "@/components/panel-layout";
import { RowMenuButton } from "@/components/row-actions";
import { ViewTabs } from "@/components/view-tabs";
import { useIsMobile } from "@/hooks/use-mobile";
import type { DockerContainer, DockerHost } from "../types";
import { ConsoleTerminal } from "../components/ConsoleTerminal";
import { ContainerStats } from "../components/ContainerStats";
import { LogViewer } from "../components/LogViewer";
import type { ContainerPageTab } from "./ContainersView";
import { containerName, useContainerActions } from "./use-container-actions";
import { ContainerStateBadge } from "./ContainerStateBadge";

/** One container: its logs, stats and shell, with the actions on top. */
export function ContainerPage({
  sessionId,
  container,
  host,
  tab,
  onTab,
  onBack,
  onRefresh,
}: {
  sessionId: string;
  container: DockerContainer | undefined;
  host: DockerHost;
  tab: ContainerPageTab;
  onTab: (tab: ContainerPageTab) => void;
  onBack: () => void;
  onRefresh: () => void;
}) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const { run, busy } = useContainerActions(sessionId, onRefresh);

  if (!container) {
    return (
      <SubPage onBack={onBack} title={t("docker.containerNotFound")}>
        {null}
      </SubPage>
    );
  }

  const name = containerName(container);
  const running = container.state === "running";
  const paused = container.state === "paused";
  const working = busy[container.id];
  const pages: { id: ContainerPageTab; label: string }[] = [
    { id: "logs", label: t("docker.logs") },
    { id: "stats", label: t("docker.stats") },
    { id: "console", label: t("docker.consoleTab") },
  ];

  return (
    <SubPage
      onBack={onBack}
      title={name}
      scroll={false}
      status={<ContainerStateBadge state={container.state} />}
      actions={
        <>
          <Button
            disabled={!!working || paused}
            busy={working === "start" || working === "stop"}
            onClick={() => void run(container, running ? "stop" : "start")}
          >
            {running ? t("docker.stop") : t("docker.start")}
          </Button>
          {!isMobile && (
            <Button
              disabled={!!working || !running}
              busy={working === "restart"}
              onClick={() => void run(container, "restart")}
            >
              {t("docker.restart")}
            </Button>
          )}
          <RowMenuButton
            actions={[
              ...(isMobile
                ? [
                    {
                      id: "restart",
                      label: t("docker.restart"),
                      icon: <SyncIcon />,
                      disabled: !!working || !running,
                      onSelect: () => void run(container, "restart"),
                    },
                  ]
                : []),
              {
                id: paused ? "unpause" : "pause",
                label: paused ? t("docker.resume") : t("docker.pause"),
                icon: paused ? <PlayIcon /> : <PauseIcon />,
                disabled: !!working || (!running && !paused),
                onSelect: () =>
                  void run(container, paused ? "unpause" : "pause"),
              },
              {
                id: "remove",
                label: t("docker.remove"),
                icon: <TrashIcon />,
                danger: true,
                separator: true,
                disabled: !!working,
                onSelect: () =>
                  void run(container, "remove").then((ok) => ok && onBack()),
              },
            ]}
          />
        </>
      }
      toolbar={
        isMobile ? (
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
        )
      }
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
    </SubPage>
  );
}
