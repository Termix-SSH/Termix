import React from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { useCarefulConfirm } from "@/components/surface/careful-confirm";
import { getErrorMessage } from "@/lib/error-message";
import { useDockerApi } from "../docker-api";
import type { DockerContainer } from "../types";

export type ContainerAction =
  "start" | "stop" | "restart" | "pause" | "unpause" | "remove";

const DONE: Record<ContainerAction, string> = {
  start: "docker.containerStarted",
  stop: "docker.containerStopped",
  restart: "docker.containerRestarted",
  pause: "docker.containerPaused",
  unpause: "docker.containerUnpaused",
  remove: "docker.containerRemoved",
};

const FAILED: Record<ContainerAction, string> = {
  start: "docker.failedToStartContainer",
  stop: "docker.failedToStopContainer",
  restart: "docker.failedToRestartContainer",
  pause: "docker.failedToTogglePauseContainer",
  unpause: "docker.failedToTogglePauseContainer",
  remove: "docker.failedToRemoveContainer",
};

/** What takes a running container away, with the button that says so. */
const STOPS = new Map<ContainerAction, string>([
  ["stop", "docker.stop"],
  ["restart", "docker.restart"],
  ["pause", "docker.pause"],
  ["remove", "common.remove"],
]);

export function containerName(container: Pick<DockerContainer, "name">) {
  return container.name.replace(/^\//, "");
}

/**
 * Start, stop, restart, pause and remove. A container shows busy until the
 * host answered; remove asks first.
 */
export function useContainerActions(sessionId: string, onChanged: () => void) {
  const { t } = useTranslation();
  const docker = useDockerApi();
  const { confirm, askFirst } = useCarefulConfirm();
  const [busy, setBusy] = React.useState<Record<string, ContainerAction>>({});

  const run = React.useCallback(
    async (
      container: DockerContainer,
      action: ContainerAction,
    ): Promise<boolean> => {
      const name = containerName(container);
      if (container.self && STOPS.has(action)) {
        const ok = await confirm({
          title: t("docker.self.title", { name }),
          description: t("docker.self.container"),
          confirmLabel: t(STOPS.get(action) ?? "common.confirm"),
          cancelLabel: t("common.cancel"),
        });
        if (!ok) return false;
      } else if (action === "remove") {
        const ok = await confirm({
          title:
            t("docker.confirmRemoveContainer", { name }) +
            (container.state === "running"
              ? " " + t("docker.runningContainerWarning")
              : ""),
          confirmLabel: t("common.remove"),
          cancelLabel: t("common.cancel"),
        });
        if (!ok) return false;
      } else if (action === "stop" || action === "restart") {
        const label = t(`careful.${action}`);
        const title = t(`careful.${action}Title`, { name });
        if (!(await askFirst({ title, confirmLabel: label }))) return false;
      }
      setBusy((current) => ({ ...current, [container.id]: action }));
      try {
        if (action === "remove") {
          await docker.removeContainer(
            sessionId,
            container.id,
            container.state === "running",
          );
        } else {
          await docker.containerAction(sessionId, container.id, action);
        }
        toast.success(t(DONE[action], { name }));
        onChanged();
        return true;
      } catch (error) {
        toast.error(t(FAILED[action], { name, error: getErrorMessage(error) }));
        return false;
      } finally {
        setBusy((current) => {
          const next = { ...current };
          delete next[container.id];
          return next;
        });
      }
    },
    [askFirst, confirm, docker, onChanged, sessionId, t],
  );

  return { run, busy };
}
