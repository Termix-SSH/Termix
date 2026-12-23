import React from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { IconButton } from "@/components/button";
import { useConfirm } from "@/components/surface/surface-scope";
import { UploadIcon } from "@/components/icons";
import { getErrorMessage } from "@/lib/error-message";
import { useDockerApi } from "./docker-api";
import type { DockerContainer, ImageUpdate } from "./types";

interface UpdatesValue {
  statusOf: (image: string) => ImageUpdate | undefined;
  updating: Set<string>;
  update: (container: DockerContainer) => void;
  updateAll: (containers: DockerContainer[]) => void;
  checking: boolean;
  check: (refresh: boolean) => Promise<void>;
}

const UpdatesContext = React.createContext<UpdatesValue>({
  statusOf: () => undefined,
  updating: new Set(),
  update: () => {},
  updateAll: () => {},
  checking: false,
  check: async () => {},
});

export const useUpdates = () => React.useContext(UpdatesContext);
export const UpdatesProvider = UpdatesContext.Provider;

const RECHECK_MS = 30 * 60 * 1000;

/**
 * Update checks for a session: on open, every 30 minutes and on demand.
 * An update runs as a job on the server, so it shows in the bottom bar.
 */
export function useUpdateChecker(
  sessionId: string | null,
  active: boolean,
  onUpdated: () => void,
) {
  const { t } = useTranslation();
  const docker = useDockerApi();
  const confirm = useConfirm();
  const [images, setImages] = React.useState<Record<string, ImageUpdate>>({});
  const [checking, setChecking] = React.useState(false);
  const [updating, setUpdating] = React.useState<Set<string>>(new Set());

  const check = React.useCallback(
    async (refresh: boolean) => {
      if (!sessionId) return;
      setChecking(true);
      try {
        const result = await docker.checkUpdates(sessionId, refresh);
        setImages(result.images);
        if (refresh) {
          const count = Object.values(result.images).filter(
            (item) => item.status === "update",
          ).length;
          toast.success(
            count > 0
              ? t("docker.updates.found", { count })
              : t("docker.updates.none"),
          );
        }
      } catch (error) {
        if (refresh) {
          toast.error(getErrorMessage(error, t("docker.updates.checkFailed")));
        }
      } finally {
        setChecking(false);
      }
    },
    [docker, sessionId, t],
  );

  React.useEffect(() => {
    if (!sessionId || !active) return;
    void check(false);
    const timer = setInterval(() => void check(false), RECHECK_MS);
    return () => clearInterval(timer);
  }, [sessionId, active, check]);

  const queued = React.useRef(new Set<string>());
  const updateAll = React.useCallback(
    async (containers: DockerContainer[]) => {
      if (!sessionId) return;
      const next = containers.filter(
        (container) => !queued.current.has(container.id),
      );
      if (!next.length || queued.current.size) return;
      const only = next.length === 1 ? next[0].name.replace(/^\//, "") : "";
      const ok = await confirm({
        title: only
          ? t("docker.updates.confirm", { name: only })
          : t("docker.updates.confirmAll", { count: next.length }),
        description: t("docker.updates.confirmHint"),
        confirmLabel: t("docker.updates.update"),
        cancelLabel: t("common.cancel"),
        destructive: false,
      });
      if (!ok || queued.current.size) return;
      for (const container of next) queued.current.add(container.id);
      setUpdating(new Set(queued.current));
      for (const container of next) {
        const name = container.name.replace(/^\//, "");
        try {
          const result = await docker.updateContainer(
            sessionId,
            container.id,
            true,
          );
          toast.success(
            result.recreated
              ? t("docker.updates.updated", { name })
              : t("docker.updates.pulled", { name }),
          );
        } catch (error) {
          toast.error(
            t("docker.updates.failed", { name, error: getErrorMessage(error) }),
          );
        } finally {
          queued.current.delete(container.id);
          setUpdating(new Set(queued.current));
        }
      }
      onUpdated();
      void check(false);
    },
    [confirm, docker, sessionId, t, onUpdated, check],
  );
  const value = React.useMemo<UpdatesValue>(
    () => ({
      statusOf: (image) => images[image],
      updating,
      update: (container) => void updateAll([container]),
      updateAll: (containers) => void updateAll(containers),
      checking,
      check,
    }),
    [images, updating, updateAll, checking, check],
  );
  return { value };
}

/** Update the container directly from its name cell. */
export function UpdateBadge({ container }: { container: DockerContainer }) {
  const { t } = useTranslation();
  const updates = useUpdates();
  if (updates.statusOf(container.image)?.status !== "update") return null;
  return (
    <IconButton
      label={t("docker.updates.update")}
      className="text-link"
      busy={updates.updating.has(container.id)}
      disabled={updates.updating.size > 0}
      onClick={(event) => {
        event.stopPropagation();
        updates.update(container);
      }}
    >
      <UploadIcon />
    </IconButton>
  );
}
