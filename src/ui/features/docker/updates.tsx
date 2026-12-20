import React from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { StatusBadge } from "@/components/status";
import { getErrorMessage } from "./error-message";
import { useDockerApi } from "./docker-api";
import type { DockerContainer, ImageUpdate } from "./types";

interface UpdatesValue {
  statusOf: (image: string) => ImageUpdate | undefined;
  updating: Set<string>;
  update: (container: DockerContainer) => void;
}

const UpdatesContext = React.createContext<UpdatesValue>({
  statusOf: () => undefined,
  updating: new Set(),
  update: () => {},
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

  const update = React.useCallback(
    (container: DockerContainer) => {
      if (!sessionId) return;
      const name = container.name.replace(/^\//, "");
      setUpdating((current) => new Set(current).add(container.id));
      docker
        .updateContainer(sessionId, container.id)
        .then((result) => {
          toast.success(
            result.recreated
              ? t("docker.updates.updated", { name })
              : t("docker.updates.pulled", { name }),
          );
          onUpdated();
          void check(false);
        })
        .catch((error) =>
          toast.error(
            t("docker.updates.failed", {
              name,
              error: getErrorMessage(error),
            }),
          ),
        )
        .finally(() =>
          setUpdating((current) => {
            const next = new Set(current);
            next.delete(container.id);
            return next;
          }),
        );
    },
    [docker, sessionId, t, onUpdated, check],
  );

  const value = React.useMemo<UpdatesValue>(
    () => ({ statusOf: (image) => images[image], updating, update }),
    [images, updating, update],
  );
  const available = Object.values(images).filter(
    (item) => item.status === "update",
  ).length;
  return { value, check, checking, available };
}

/** "Update" next to a container whose image has a newer version. */
export function UpdateBadge({
  image,
}: {
  image: string;
}): React.ReactElement | null {
  const { t } = useTranslation();
  const { statusOf } = useUpdates();
  if (statusOf(image)?.status !== "update") return null;
  return <StatusBadge tone="info">{t("docker.updates.badge")}</StatusBadge>;
}
