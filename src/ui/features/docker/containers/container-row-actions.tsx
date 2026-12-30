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
import type { RowAction } from "@/components/row-actions";
import { copyToClipboard } from "@/lib/clipboard";
import type { useUpdates } from "@/features/docker/use-updates";
import type { Rollbacks } from "@/features/docker/use-rollbacks";
import type { DockerContainer } from "../types";
import type { ContainerPageTab } from "./ContainersView";
import { containerName, type ContainerAction } from "./use-container-actions";

interface RowContext {
  t: (key: string) => string;
  canChange: boolean;
  canBrowse?: boolean;
  onOpen: (container: DockerContainer, tab: ContainerPageTab) => void;
  run: (container: DockerContainer, action: ContainerAction) => unknown;
  onDuplicate?: (container: DockerContainer) => void;
  rollbacks: Rollbacks;
  updates: ReturnType<typeof useUpdates>;
}

/** The entries that change the container. */
function changeActions(
  container: DockerContainer,
  { t, run, onDuplicate, rollbacks, updates }: RowContext,
): RowAction[] {
  const running = container.state === "running";
  const paused = container.state === "paused";
  const update = updates.statusOf(container.image)?.status === "update";
  return [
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
      id: "remove",
      label: t("docker.remove"),
      icon: <TrashIcon />,
      danger: true,
      onSelect: () => void run(container, "remove"),
    },
  ];
}

export function containerRowActions(
  container: DockerContainer,
  context: RowContext,
): RowAction[] {
  const { t, canChange, canBrowse, onOpen } = context;
  const running = container.state === "running";
  const all: RowAction[] = [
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
  ];
  const copyId: RowAction = {
    id: "copy-id",
    label: t("docker.copyId"),
    icon: <CopyIcon />,
    separator: true,
    onSelect: () => void copyToClipboard(container.id),
  };
  if (!canChange) return [...all, copyId];
  const changes = changeActions(container, context);
  // Copy ID sits just before Remove, the last entry.
  return [...all, ...changes.slice(0, -1), copyId, ...changes.slice(-1)];
}
