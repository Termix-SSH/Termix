import React from "react";
import { useTranslation } from "@/app-api";
import { EmptyState } from "@/components/empty-state";
import { ActionRow, Pane } from "@/components/pane";
import { ToolbarSelect } from "@/components/panel-layout";
import { ConsoleTerminal } from "../components/ConsoleTerminal";
import type { DockerHost, StackService } from "../types";

/** A shell in one of the stack's running services. */
export function StackTerminal({
  services,
  selected,
  onSelect,
  host,
}: {
  services: StackService[];
  selected: string;
  onSelect: (service: string) => void;
  host: DockerHost;
}): React.ReactElement {
  const { t } = useTranslation();
  const running = services.filter((item) => item.state === "running");
  const active =
    running.find((item) => item.service === selected) ?? running[0];
  if (!active) return <EmptyState title={t("docker.stacks.noRunning")} />;

  return (
    <>
      {running.length > 1 && (
        <ActionRow>
          <ToolbarSelect
            label={t("docker.stacks.service")}
            value={active.service}
            onChange={onSelect}
            options={running.map((item) => ({
              value: item.service,
              label: item.service,
            }))}
          />
        </ActionRow>
      )}
      <Pane
        edge={running.length > 1 ? "top" : "none"}
        className="flex min-h-0 flex-1 flex-col"
      >
        <ConsoleTerminal
          key={active.id}
          containerId={active.id}
          containerName={active.service}
          containerState={active.state}
          hostConfig={host}
        />
      </Pane>
    </>
  );
}
