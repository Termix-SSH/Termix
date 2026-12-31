import type { TranslateFn } from "@/app-api";
import {
  DownloadIcon,
  MoveToBottomIcon,
  PauseIcon,
  PlayIcon,
  RocketIcon,
  SquareIcon,
  SyncIcon,
  TrashIcon,
} from "@/components/icons";
import type { RowAction } from "@/components/row-actions";
import type { StackActions } from "./use-stack-actions";

// These need the compose file, which only Termix's own stacks have.
const NEEDS_FILES = ["redeploy", "pull"];

/** The menu next to Deploy. */
export function stackMenu(
  t: TranslateFn,
  { run, runAsked, ask }: StackActions,
  paused: boolean,
  busy: boolean,
  managed: boolean,
): RowAction[] {
  const items: RowAction[] = [
    {
      id: "restart",
      label: t("docker.restart"),
      icon: <SyncIcon />,
      disabled: busy,
      onSelect: () => void runAsked("restart"),
    },
    {
      id: "stop",
      label: t("docker.stop"),
      icon: <SquareIcon />,
      disabled: busy,
      onSelect: () => void runAsked("stop"),
    },
    {
      id: paused ? "unpause" : "pause",
      label: paused ? t("docker.resume") : t("docker.pause"),
      icon: paused ? <PlayIcon /> : <PauseIcon />,
      disabled: busy,
      onSelect: () => void runAsked(paused ? "unpause" : "pause"),
    },
    {
      id: "redeploy",
      label: t("docker.stacks.redeploy"),
      icon: <RocketIcon />,
      disabled: busy,
      onSelect: () => void runAsked("redeploy"),
    },
    {
      id: "pull",
      label: t("docker.stacks.pull"),
      icon: <DownloadIcon />,
      disabled: busy,
      onSelect: () => void run("pull"),
    },
    {
      id: "down",
      label: t("docker.stacks.down"),
      icon: <MoveToBottomIcon />,
      disabled: busy,
      separator: true,
      onSelect: () => void ask("down"),
    },
    {
      id: "destroy",
      label: t("docker.stacks.destroy"),
      icon: <TrashIcon />,
      danger: true,
      disabled: busy,
      onSelect: () => void ask("destroy"),
    },
  ];
  return managed
    ? items
    : items.filter((item) => !NEEDS_FILES.includes(item.id));
}
