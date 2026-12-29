import React from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { useCarefulConfirm } from "@/components/surface/careful-confirm";
import type { HostId } from "@/lib/careful-hosts";
import { getErrorMessage } from "@/lib/error-message";
import type { Rollback } from "@/types/docker-disk";
import { useDockerApi } from "@/features/docker/docker-api";

export interface Rollbacks {
  of: (name: string) => Rollback | undefined;
  /** The name of the container that is being put back. */
  busy: string | null;
  reload: () => void;
  restore: (name: string) => Promise<void>;
  /** The update is fine, so the old image can go. */
  forget: (name: string) => Promise<void>;
}

/** The containers of a host that can still go back to their old image. */
export function useRollbacks(
  sessionId: string | null,
  active: boolean,
  onChanged: () => void,
  hostId?: HostId,
): Rollbacks {
  const { t } = useTranslation();
  const docker = useDockerApi();
  const { confirm } = useCarefulConfirm(hostId);
  const [list, setList] = React.useState<Rollback[]>([]);
  const [busy, setBusy] = React.useState<string | null>(null);

  const reload = React.useCallback(() => {
    if (!sessionId) return;
    void docker
      .rollbacks(sessionId)
      .then((result) => setList(result.rollbacks ?? []))
      .catch(() => {});
  }, [docker, sessionId]);

  React.useEffect(() => {
    if (active) reload();
  }, [active, reload]);

  const restore = React.useCallback(
    async (name: string) => {
      const item = list.find((entry) => entry.name === name);
      if (!sessionId || !item) return;
      const ok = await confirm({
        title: t("docker.rollback.confirm", { name }),
        description: t("docker.rollback.volumeWarning"),
        confirmLabel: t("docker.rollback.goBack"),
        cancelLabel: t("common.cancel"),
      });
      if (!ok) return;
      setBusy(name);
      try {
        await docker.restoreRollback(sessionId, name);
        toast.success(t("docker.rollback.done", { name }));
        onChanged();
      } catch (error) {
        toast.error(
          t("docker.rollback.failed", { name, error: getErrorMessage(error) }),
        );
      } finally {
        setBusy(null);
        reload();
      }
    },
    [confirm, docker, list, onChanged, reload, sessionId, t],
  );

  const forget = React.useCallback(
    async (name: string) => {
      if (!sessionId) return;
      try {
        await docker.forgetRollback(sessionId, name);
      } catch (error) {
        toast.error(getErrorMessage(error));
      }
      reload();
    },
    [docker, reload, sessionId],
  );

  return React.useMemo(
    () => ({
      of: (name) => list.find((entry) => entry.name === name),
      busy,
      reload,
      restore,
      forget,
    }),
    [list, busy, reload, restore, forget],
  );
}
