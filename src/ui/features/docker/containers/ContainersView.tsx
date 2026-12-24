import React from "react";
import { useTranslation } from "@/app-api";
import { Button, IconButton } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import {
  ContainerIcon,
  CopyIcon,
  FileDirectoryIcon,
  HistoryIcon,
  InfoIcon,
  ListUnorderedIcon,
  PauseIcon,
  PlayIcon,
  PulseIcon,
  SquareIcon,
  SyncIcon,
  TerminalIcon,
  TrashIcon,
  UploadIcon,
} from "@/components/icons";
import { TableLayout } from "@/components/layouts/layouts";
import { LoadingState } from "@/components/loading-state";
import { ToolbarSelect } from "@/components/panel-layout";
import type { RowAction } from "@/components/row-actions";
import { ListRow } from "@/components/list";
import { DockerPhoneList } from "../components/DockerPhoneList";
import { SearchBox } from "@/components/search-box";
import { Table, type TableColumn } from "@/components/table";
import { useAdaptivePolling } from "@/hooks/use-adaptive-polling";
import { useIsMobile } from "@/hooks/use-mobile";
import { copyToClipboard } from "@/lib/clipboard";
import { useDockerApi } from "../docker-api";
import type { DockerContainer, DockerStats } from "../types";
import { UpdateBadge, useUpdates } from "../updates";
import type { Rollbacks } from "../rollback";
import { containerName, useContainerActions } from "./use-container-actions";
import { ContainerStateBadge } from "./ContainerStateBadge";

export type ContainerPageTab =
  "logs" | "stats" | "console" | "files" | "details";

const STATES = ["running", "paused", "exited", "restarting"] as const;

function percent(value: string | undefined): number | null {
  const parsed = Number.parseFloat(value ?? "");
  return Number.isFinite(parsed) ? parsed : null;
}

/** Splits "0.0.0.0:8080->80/tcp, [::]:8080->80/tcp" and drops repeats. */
export function portList(ports: string): string[] {
  const seen = new Set<string>();
  for (const part of ports.split(",")) {
    const text = part.trim().replace(/^(?:0\.0\.0\.0|\[::\]):/, "");
    if (text) seen.add(text);
  }
  return [...seen];
}

/**
 * The containers of a host: state, image, ports, CPU and memory, with
 * start or stop, restart, logs and shell on each row and the rest in the
 * row menu.
 */
export function ContainersView({
  nav,
  sessionId,
  containers,
  loaded,
  onRefresh,
  onOpen,
  canBrowse,
  onCreate,
  onDuplicate,
  rollbacks,
}: {
  /** Missing where the host can't make containers. */
  onCreate?: () => void;
  onDuplicate?: (container: DockerContainer) => void;
  rollbacks: Rollbacks;
  nav: React.ReactNode;
  sessionId: string;
  containers: DockerContainer[];
  loaded: boolean;
  onRefresh: () => void;
  onOpen: (container: DockerContainer, tab: ContainerPageTab) => void;
  /** False while Files is off or the host can't be browsed. */
  canBrowse?: boolean;
}) {
  const { t } = useTranslation();
  const docker = useDockerApi();
  const isMobile = useIsMobile();
  const updates = useUpdates();
  const outdated = containers.filter(
    (container) => updates.statusOf(container.image)?.status === "update",
  );
  const { run, busy } = useContainerActions(sessionId, onRefresh);
  const [search, setSearch] = React.useState("");
  const [state, setState] = React.useState<string>("all");
  const [stats, setStats] = React.useState<Record<string, DockerStats>>({});

  const anyRunning = containers.some((item) => item.state === "running");
  useAdaptivePolling(
    async () => {
      const rows = await docker.allStats(sessionId);
      const next: Record<string, DockerStats> = {};
      for (const row of rows) next[row.id.slice(0, 12)] = row;
      setStats(next);
      return true;
    },
    { minIntervalMs: 5000, maxIntervalMs: 15000, stablePollsPerStep: 4 },
    anyRunning && !isMobile,
  );
  const statsOf = (container: DockerContainer) =>
    container.state === "running"
      ? stats[container.id.slice(0, 12)]
      : undefined;

  const needle = search.trim().toLowerCase();
  const rows = containers.filter(
    (item) =>
      (state === "all" || item.state === state) &&
      (!needle ||
        [containerName(item), item.image, item.id].some((value) =>
          value.toLowerCase().includes(needle),
        )),
  );

  const actionsFor = (container: DockerContainer): RowAction[] => {
    const running = container.state === "running";
    const paused = container.state === "paused";
    const update = updates.statusOf(container.image)?.status === "update";
    return [
      {
        id: "logs",
        label: t("docker.logs"),
        icon: <ListUnorderedIcon />,
        onSelect: () => onOpen(container, "logs"),
      },
      {
        id: "stats",
        label: t("docker.stats"),
        icon: <PulseIcon />,
        onSelect: () => onOpen(container, "stats"),
      },
      {
        id: "console",
        label: t("docker.consoleTab"),
        icon: <TerminalIcon />,
        disabled: !running,
        onSelect: () => onOpen(container, "console"),
      },
      ...(canBrowse
        ? [
            {
              id: "files",
              label: t("docker.files.tab"),
              icon: <FileDirectoryIcon />,
              onSelect: () => onOpen(container, "files"),
            },
          ]
        : []),
      {
        id: "details",
        label: t("docker.resources.inspect"),
        icon: <InfoIcon />,
        onSelect: () => onOpen(container, "details"),
      },
      {
        id: running ? "stop" : "start",
        label: running ? t("docker.stop") : t("docker.start"),
        icon: running ? <SquareIcon /> : <PlayIcon />,
        separator: true,
        disabled: paused,
        onSelect: () => void run(container, running ? "stop" : "start"),
      },
      {
        id: "restart",
        label: t("docker.restart"),
        icon: <SyncIcon />,
        disabled: !running,
        onSelect: () => void run(container, "restart"),
      },
      {
        id: paused ? "unpause" : "pause",
        label: paused ? t("docker.resume") : t("docker.pause"),
        icon: paused ? <PlayIcon /> : <PauseIcon />,
        disabled: !running && !paused,
        onSelect: () => void run(container, paused ? "unpause" : "pause"),
      },
      ...(rollbacks.of(containerName(container))
        ? [
            {
              id: "go-back",
              label: t("docker.rollback.goBack"),
              icon: <HistoryIcon />,
              disabled: rollbacks.busy !== null,
              onSelect: () => void rollbacks.restore(containerName(container)),
            },
          ]
        : []),
      ...(update
        ? [
            {
              id: "update",
              label: t("docker.updates.update"),
              icon: <UploadIcon />,
              disabled: updates.updating.size > 0,
              onSelect: () => updates.update(container),
            },
          ]
        : []),
      ...(onDuplicate
        ? [
            {
              id: "duplicate",
              label: t("docker.duplicate"),
              icon: <ContainerIcon />,
              onSelect: () => onDuplicate(container),
            },
          ]
        : []),
      {
        id: "copy-id",
        label: t("docker.copyId"),
        icon: <CopyIcon />,
        separator: true,
        onSelect: () => void copyToClipboard(container.id),
      },
      {
        id: "remove",
        label: t("docker.remove"),
        icon: <TrashIcon />,
        danger: true,
        onSelect: () => void run(container, "remove"),
      },
    ];
  };

  const columns: TableColumn<DockerContainer>[] = [
    {
      id: "name",
      header: t("docker.name"),
      width: 220,
      sortValue: (item) => containerName(item),
      cell: (item) => (
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate">{containerName(item)}</span>
          <UpdateBadge container={item} />
        </span>
      ),
    },
    {
      id: "state",
      header: t("docker.state"),
      width: 110,
      sortValue: (item) => item.state,
      cell: (item) => (
        <ContainerStateBadge state={item.state} title={item.status}>
          {busy[item.id] ? t("docker.working") : undefined}
        </ContainerStateBadge>
      ),
    },
    {
      id: "image",
      header: t("docker.image"),
      width: 240,
      mono: true,
      dim: true,
      sortValue: (item) => item.image,
      cell: (item) => <span className="truncate">{item.image}</span>,
    },
    {
      id: "ports",
      header: t("docker.ports"),
      width: 180,
      mono: true,
      dim: true,
      cell: (item) => (
        <span className="truncate" title={item.ports}>
          {portList(item.ports ?? "").join(", ")}
        </span>
      ),
    },
    {
      id: "cpu",
      header: t("docker.cpu"),
      width: 72,
      align: "end",
      mono: true,
      sortValue: (item) => percent(statsOf(item)?.cpu),
      cell: (item) => statsOf(item)?.cpu ?? "",
    },
    {
      id: "memory",
      header: t("docker.memory"),
      width: 96,
      align: "end",
      mono: true,
      sortValue: (item) => percent(statsOf(item)?.memoryPercent),
      cell: (item) => {
        const value = statsOf(item);
        return value ? (
          <span title={`${value.memoryUsed} / ${value.memoryLimit}`}>
            {value.memoryUsed}
          </span>
        ) : (
          ""
        );
      },
    },
    {
      id: "actions",
      header: "",
      width: 136,
      cell: (item) => {
        const running = item.state === "running";
        const working = !!busy[item.id];
        return (
          <span className="flex items-center justify-end">
            <IconButton
              label={running ? t("docker.stop") : t("docker.start")}
              disabled={working || item.state === "paused"}
              busy={busy[item.id] === "start" || busy[item.id] === "stop"}
              onClick={(event) => {
                event.stopPropagation();
                void run(item, running ? "stop" : "start");
              }}
            >
              {running ? <SquareIcon /> : <PlayIcon />}
            </IconButton>
            <IconButton
              label={t("docker.restart")}
              disabled={working || !running}
              busy={busy[item.id] === "restart"}
              onClick={(event) => {
                event.stopPropagation();
                void run(item, "restart");
              }}
            >
              <SyncIcon />
            </IconButton>
            <IconButton
              label={t("docker.logs")}
              onClick={(event) => {
                event.stopPropagation();
                onOpen(item, "logs");
              }}
            >
              <ListUnorderedIcon />
            </IconButton>
            <IconButton
              label={t("docker.consoleTab")}
              disabled={!running}
              onClick={(event) => {
                event.stopPropagation();
                onOpen(item, "console");
              }}
            >
              <TerminalIcon />
            </IconButton>
          </span>
        );
      },
    },
  ];

  const empty = !loaded ? (
    <LoadingState label={t("docker.loadingContainers")} />
  ) : (
    <EmptyState
      icon={ContainerIcon}
      title={t(
        containers.length === 0
          ? "docker.noContainersFound"
          : "docker.noContainersMatchFilters",
      )}
      hint={t(
        containers.length === 0
          ? "docker.noContainersFoundHint"
          : "docker.noContainersMatchFiltersHint",
      )}
    />
  );
  const updateParts = outdated.length > 0 && (
    <>
      <span className="text-small text-fg-dim whitespace-nowrap">
        {t("docker.updates.available", { count: outdated.length })}
      </span>
      <Button
        disabled={updates.updating.size > 0}
        onClick={() => updates.updateAll(outdated)}
      >
        {t("docker.updates.updateAll")}
      </Button>
    </>
  );
  return (
    <TableLayout
      actions={
        <>
          {nav}
          {onCreate && (
            <Button variant="primary" onClick={() => onCreate()}>
              {t("docker.create.title")}
            </Button>
          )}
        </>
      }
      // On a phone the row is too narrow for these beside the search.
      band={isMobile ? updateParts || undefined : undefined}
      end={
        <>
          {!isMobile && updateParts}
          <IconButton
            label={t("docker.updates.check")}
            disabled={updates.checking}
            onClick={() => void updates.check(true)}
          >
            <UploadIcon />
          </IconButton>
          <SearchBox
            value={search}
            onChange={setSearch}
            placeholder={t("docker.searchPlaceholder")}
          />
          <ToolbarSelect
            value={state}
            onChange={setState}
            label={t("docker.allStatuses")}
            options={[
              { value: "all", label: t("docker.allStatuses") },
              ...STATES.map((value) => ({
                value,
                label: t(
                  `docker.state${value[0].toUpperCase()}${value.slice(1)}`,
                ),
              })),
            ]}
          />
          <IconButton label={t("docker.refresh")} onClick={onRefresh}>
            <SyncIcon />
          </IconButton>
        </>
      }
    >
      {isMobile ? (
        <DockerPhoneList<DockerContainer>
          label={t("docker.containers")}
          rows={rows}
          name={containerName}
          state={(item) => item.state}
          empty={empty}
        >
          {(item) => (
            <ListRow
              key={item.id}
              title={containerName(item)}
              badges={<UpdateBadge container={item} />}
              end={
                <ContainerStateBadge state={item.state} title={item.status}>
                  {busy[item.id] ? t("docker.working") : undefined}
                </ContainerStateBadge>
              }
              menu={actionsFor(item)}
              onSelect={() => onOpen(item, "logs")}
            />
          )}
        </DockerPhoneList>
      ) : (
        <Table
          className="pb-2"
          columns={columns}
          rows={rows}
          rowKey={(item) => item.id}
          label={t("docker.containers")}

          onRowOpen={(item) => onOpen(item, "logs")}
          rowActions={actionsFor}
          state={empty}
        />
      )}
    </TableLayout>
  );
}
