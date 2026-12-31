import { toast } from "sonner";
import { useTranslation, type TranslateFn } from "@/app-api";
import { useCarefulConfirm } from "@/components/surface/careful-confirm";
import type { HostId } from "@/lib/careful-hosts";
import { getErrorMessage } from "@/lib/error-message";
import { useDockerApi } from "@/features/docker/docker-api";
import React from "react";
import type { DockerContainer, ImageUpdate } from "@/features/docker/types";

/** Says what a check found, and what it could not look at. */
function reportCheck(images: ImageUpdate[], t: TranslateFn) {
  if (images.some((image) => image.reason === "buildx")) {
    toast.error(t("docker.updates.needsBuildx"));
    return;
  }
  if (images.some((image) => image.reason === "skopeo")) {
    toast.error(t("docker.updates.needsSkopeo"));
    return;
  }
  const count = images.filter((image) => image.status === "update").length;
  const limited = images.some((image) => image.reason === "limit");
  const unchecked = images.filter(
    (image) => image.status === "unknown" && image.reason !== "local",
  ).length;
  if (count > 0) toast.success(t("docker.updates.found", { count }));
  if (limited) {
    toast.warning(t("docker.updates.limited"));
  } else if (unchecked > 0) {
    toast.warning(t("docker.updates.unchecked", { count: unchecked }));
  }
  if (!count && !unchecked) toast.success(t("docker.updates.none"));
}

/**
 * Update checks for a session: on open, every 30 minutes and on demand.
 * An update runs as a job on the server, so it shows in the bottom bar.
 */
export function useUpdateChecker(
  sessionId: string | null,
  active: boolean,
  onUpdated: () => void,
  hostId?: HostId,
) {
  const { t } = useTranslation();
  const docker = useDockerApi();
  const { confirm } = useCarefulConfirm(hostId);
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
        if (refresh) reportCheck(Object.values(result.images), t);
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

export interface UpdatesValue {
  statusOf: (image: string) => ImageUpdate | undefined;
  updating: Set<string>;
  update: (container: DockerContainer) => void;
  updateAll: (containers: DockerContainer[]) => void;
  checking: boolean;
  check: (refresh: boolean) => Promise<void>;
}

export const UpdatesContext = React.createContext<UpdatesValue>({
  statusOf: () => undefined,
  updating: new Set(),
  update: () => {},
  updateAll: () => {},
  checking: false,
  check: async () => {},
});

const RECHECK_MS = 30 * 60 * 1000;

export const useUpdates = () => React.useContext(UpdatesContext);
