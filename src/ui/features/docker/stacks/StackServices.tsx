import React from "react";
import { useTranslation } from "@/app-api";
import { IconButton } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import {
  ListUnorderedIcon,
  PlayIcon,
  SquareIcon,
  SyncIcon,
  TerminalIcon,
} from "@/components/icons";
import { StatusBadge } from "@/components/status";
import { Table, type TableColumn } from "@/components/table";
import { useIsMobile } from "@/hooks/use-mobile";
import { useCanChange } from "../can-change";
import type { StackAction, StackService } from "../types";
import { stackTone } from "./stack-utils";
import { containerStateLabel } from "@/features/docker/containers/state-label";

interface Row {
  service: string;
  item: StackService | undefined;
}

/** The services of a stack, each with its own start, stop, logs and shell. */
export function StackServices({
  names,
  services,
  busy,
  onRun,
  onLogs,
  onConsole,
}: {
  names: string[];
  services: StackService[];
  busy: string | null;
  onRun: (action: StackAction, service: string) => void;
  onLogs: (service: string) => void;
  onConsole: (service: string) => void;
}): React.ReactElement {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const canChange = useCanChange();
  const rows: Row[] = names.map((service) => ({
    service,
    item: services.find((entry) => entry.service === service),
  }));
  const isBusy = busy !== null;
  const stateText = (row: Row) =>
    row.item
      ? containerStateLabel(row.item.health || row.item.state, t)
      : t("docker.stacks.notCreated");

  const columns: TableColumn<Row>[] = [
    {
      id: "service",
      header: t("docker.stacks.service"),
      width: 200,
      sortValue: (row) => row.service,
      cell: (row) => (
        <span className="truncate font-strong">{row.service}</span>
      ),
    },
    {
      id: "state",
      header: t("docker.state"),
      width: 120,
      sortValue: stateText,
      cell: (row) => (
        <StatusBadge
          tone={stackTone(row.item?.health || row.item?.state || "")}
        >
          {stateText(row)}
        </StatusBadge>
      ),
    },
    ...(isMobile
      ? []
      : ([
          {
            id: "image",
            header: t("docker.image"),
            width: 220,
            dim: true,
            cell: (row) => row.item?.image ?? "",
          },
          {
            id: "ports",
            header: t("docker.ports"),
            mono: true,
            dim: true,
            cell: (row) => row.item?.ports ?? "",
          },
          {
            id: "actions",
            header: "",
            align: "end",
            width: 160,
            cell: (row) => {
              const running = row.item?.state === "running";
              return (
                <span className="flex items-center justify-end">
                  {!canChange ? null : running ? (
                    <IconButton
                      label={t("docker.stop")}
                      disabled={isBusy}
                      onClick={() => onRun("stop", row.service)}
                    >
                      <SquareIcon />
                    </IconButton>
                  ) : (
                    <IconButton
                      label={t("docker.start")}
                      disabled={isBusy}
                      onClick={() =>
                        onRun(row.item ? "start" : "deploy", row.service)
                      }
                    >
                      <PlayIcon />
                    </IconButton>
                  )}
                  {canChange && (
                    <IconButton
                      label={t("docker.restart")}
                      disabled={isBusy || !row.item}
                      onClick={() => onRun("restart", row.service)}
                    >
                      <SyncIcon />
                    </IconButton>
                  )}
                  <IconButton
                    label={t("docker.logs")}
                    onClick={() => onLogs(row.service)}
                  >
                    <ListUnorderedIcon />
                  </IconButton>
                  <IconButton
                    label={t("docker.consoleTab")}
                    disabled={!running}
                    onClick={() => onConsole(row.service)}
                  >
                    <TerminalIcon />
                  </IconButton>
                </span>
              );
            },
          },
        ] satisfies TableColumn<Row>[])),
  ];

  return (
    <Table
      label={t("docker.stacks.overview")}
      rows={rows}
      rowKey={(row) => row.service}
      columns={columns}
      onRowOpen={(row) => onLogs(row.service)}
      openOnClick={isMobile}
      rowActions={(row) => {
        const running = row.item?.state === "running";
        const changes = [
          {
            id: running ? "stop" : "start",
            label: running ? t("docker.stop") : t("docker.start"),
            disabled: isBusy,
            onSelect: () =>
              onRun(
                running ? "stop" : row.item ? "start" : "deploy",
                row.service,
              ),
          },
          {
            id: "restart",
            label: t("docker.restart"),
            disabled: isBusy || !row.item,
            onSelect: () => onRun("restart", row.service),
          },
          {
            id: "pull",
            label: t("docker.stacks.pull"),
            disabled: isBusy,
            onSelect: () => onRun("pull", row.service),
          },
        ];
        return [
          ...(canChange ? changes : []),
          {
            id: "logs",
            label: t("docker.logs"),
            separator: canChange,
            onSelect: () => onLogs(row.service),
          },
          {
            id: "console",
            label: t("docker.consoleTab"),
            disabled: !running,
            onSelect: () => onConsole(row.service),
          },
        ];
      }}
      state={<EmptyState title={t("docker.stacks.noServices")} />}
    />
  );
}
