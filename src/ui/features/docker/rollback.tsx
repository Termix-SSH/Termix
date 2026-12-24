import { formatDate } from "@/lib/format";
import React from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { HistoryIcon } from "@/components/icons";
import { Pane } from "@/components/pane";
import { useConfirm } from "@/components/surface/surface-scope";
import { getErrorMessage } from "@/lib/error-message";
import type { Rollback } from "@/types/docker-disk";
import { useDockerApi } from "./docker-api";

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
): Rollbacks {
  const { t } = useTranslation();
  const docker = useDockerApi();
  const confirm = useConfirm();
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

/** On a container that was updated: what is kept, and the way back. */
export function RollbackBand({
  name,
  rollbacks,
}: {
  name: string;
  rollbacks: Rollbacks;
}) {
  const { t } = useTranslation();
  const item = rollbacks.of(name);
  if (!item) return null;
  const day = (time: number) => formatDate(time);
  return (
    <Pane
      data-slot="rollback-band"
      className="flex shrink-0 flex-wrap items-center gap-2 px-3 py-2"
    >
      <HistoryIcon className="size-icon shrink-0 text-warn" />
      <div className="min-w-0 flex-1 basis-list">
        <p className="text-normal text-fg">
          {t("docker.rollback.updated", {
            date: day(item.updatedAt),
            until: day(item.expiresAt),
          })}
        </p>
        <p className="text-small text-fg-dim">
          {t("docker.rollback.volumeWarning")}
        </p>
      </div>
      <Button
        busy={rollbacks.busy === name}
        onClick={() => void rollbacks.restore(name)}
      >
        {t("docker.rollback.goBack")}
      </Button>
      <Button
        variant="ghost"
        disabled={rollbacks.busy === name}
        onClick={() => void rollbacks.forget(name)}
      >
        {t("docker.rollback.fine")}
      </Button>
    </Pane>
  );
}
