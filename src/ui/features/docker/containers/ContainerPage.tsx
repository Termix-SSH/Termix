import React from "react";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { SubPageHeader, useSubPage } from "@/components/sub-page";
import { Pane } from "@/components/pane";
import { ToolbarSelect } from "@/components/panel-layout";
import { RowMenuButton } from "@/components/row-actions";
import { StatusBadge } from "@/components/status";
import { ViewTabs } from "@/components/view-tabs";
import { useIsMobile } from "@/hooks/use-mobile";
import type { DockerContainer, DockerHost } from "../types";
import { ConsoleTerminal } from "../components/ConsoleTerminal";
import { ContainerStats } from "../components/ContainerStats";
import { LogViewer } from "../components/LogViewer";
import type { ContainerPageTab } from "./ContainersView";
import { containerName, useContainerActions } from "./use-container-actions";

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

  const subPage = useSubPage(onBack);

  if (!container) {
    return (
      <div {...subPage} className="flex min-h-0 flex-1 flex-col outline-none">
        <SubPageHeader onBack={onBack} backLabel={t("docker.backToList")}>
          <span className="text-normal text-fg-dim">
            {t("docker.containerNotFound")}
          </span>
        </SubPageHeader>
      </div>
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
    <div
      {...subPage}
      className="flex min-h-0 min-w-0 flex-1 flex-col outline-none"
    >
      <SubPageHeader
        onBack={onBack}
        backLabel={t("docker.backToList")}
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
                        disabled: !!working || !running,
                        onSelect: () => void run(container, "restart"),
                      },
                    ]
                  : []),
                {
                  id: paused ? "unpause" : "pause",
                  label: paused ? t("docker.resume") : t("docker.pause"),
                  disabled: !!working || (!running && !paused),
                  onSelect: () =>
                    void run(container, paused ? "unpause" : "pause"),
                },
                {
                  id: "remove",
                  label: t("docker.remove"),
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
      >
        <span className="min-w-0 truncate text-normal text-fg" title={name}>
          {name}
        </span>
        {!isMobile && <StatusBadge state={container.state} />}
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
          <ViewTabs
            className="ml-2"
            label={name}
            value={tab}
            onChange={onTab}
            tabs={pages}
          />
        )}
      </SubPageHeader>
      <Pane edge="top" className="flex min-h-0 flex-1 flex-col">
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
      </Pane>
    </div>
  );
}
