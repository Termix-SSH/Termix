import { useEffect, useState } from "react";
import { useTranslation } from "@/app-api";
import { formatDateTime } from "@/lib/format";
import { AlertIcon } from "@/components/icons";
import { Button } from "@/components/button";
import { useConfirm } from "@/components/surface/surface-hooks";
import {
  getSyncConflicts,
  getSyncErrors,
  retrySyncErrors,
  settleAllSyncConflicts,
  settleSyncConflict,
  type SyncStatus,
} from "./api";
import { Section } from "./PanelParts";
import { refreshSyncStatus } from "./status";
import { usePanelAction } from "./use-panel-action";

/** A server put back from an old backup can leave thousands. */
const SHOWN = 100;

/** Read again after every sync and whenever the number changes. */
function useIssues<T>(read: () => Promise<T[]>, count: number, at: unknown) {
  const [items, setItems] = useState<T[]>([]);
  useEffect(() => {
    let live = true;
    read()
      .then((next) => {
        if (live) setItems(next);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [read, count, at]);
  return items;
}

function NotShown({ count }: { count: number }) {
  const { t } = useTranslation();
  if (count <= SHOWN) return null;
  return (
    <p className="text-small text-fg-dim">
      {t("sync.notShown", { count: count - SHOWN })}
    </p>
  );
}

export function SyncConflicts({ status }: { status: SyncStatus }) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const { busy, run } = usePanelAction();
  const conflicts = useIssues(
    getSyncConflicts,
    status.conflicts ?? 0,
    status.lastSyncAt,
  );
  if (conflicts.length === 0) return null;

  const settleAll = async (keep: "mine" | "server") => {
    const mine = keep === "mine";
    const ok = await confirm({
      title: t(mine ? "sync.keepAllMineTitle" : "sync.keepAllServerTitle"),
      description: t(mine ? "sync.keepAllMineBody" : "sync.keepAllServerBody", {
        count: conflicts.length,
      }),
      confirmLabel: t(mine ? "sync.keepAllMine" : "sync.keepAllServer"),
    });
    if (!ok) return;
    await run("all", async () => {
      const { failed } = await settleAllSyncConflicts(keep);
      refreshSyncStatus();
      if (failed > 0) throw new Error("Some conflicts were not settled");
    });
  };
  const settle = (id: number, keep: "mine" | "server") =>
    run(String(id), async () => {
      await settleSyncConflict(id, keep);
      refreshSyncStatus();
    });

  return (
    <Section
      title={t("sync.conflictsTitle")}
      description={t("sync.conflictsDescription")}
      action={
        conflicts.length > 1 && (
          <>
            <Button
              disabled={busy !== null}
              onClick={() => void settleAll("mine")}
            >
              {t("sync.keepAllMine")}
            </Button>
            <Button
              disabled={busy !== null}
              onClick={() => void settleAll("server")}
            >
              {t("sync.keepAllServer")}
            </Button>
          </>
        )
      }
    >
      <div role="list" className="flex flex-col">
        {conflicts.slice(0, SHOWN).map((conflict) => {
          const kind = t(`sync.entities.${conflict.entityType}`, {
            defaultValue: conflict.entityType,
          });
          const at = conflict.createdAt && formatDateTime(conflict.createdAt);
          return (
            <div
              key={conflict.id}
              role="listitem"
              className="flex min-h-row items-center justify-between gap-2"
            >
              <div className="flex min-w-0 flex-col">
                <span className="truncate text-normal text-fg">
                  {conflict.name || kind}
                </span>
                <span className="text-small text-fg-dim">
                  {[conflict.name && kind, at].filter(Boolean).join(" | ")}
                </span>
              </div>
              <div className="flex shrink-0 gap-1">
                <Button
                  disabled={busy !== null}
                  onClick={() => void settle(conflict.id, "mine")}
                >
                  {t("sync.keepMine")}
                </Button>
                <Button
                  disabled={busy !== null}
                  onClick={() => void settle(conflict.id, "server")}
                >
                  {t("sync.keepServer")}
                </Button>
              </div>
            </div>
          );
        })}
      </div>
      <NotShown count={conflicts.length} />
    </Section>
  );
}

export function SyncErrors({
  status,
  onStatus,
}: {
  status: SyncStatus;
  onStatus: (status: SyncStatus) => void;
}) {
  const { t } = useTranslation();
  const { busy, run } = usePanelAction();
  const errors = useIssues(
    getSyncErrors,
    status.errors ?? 0,
    status.lastSyncAt,
  );
  if (errors.length === 0) return null;
  return (
    <Section
      title={t("sync.errorsTitle")}
      description={t("sync.errorsDescription")}
      action={
        <Button
          disabled={busy === "retry"}
          onClick={() =>
            void run("retry", async () => {
              onStatus(await retrySyncErrors());
            })
          }
        >
          {t("sync.retry")}
        </Button>
      }
    >
      <div role="list" className="flex flex-col gap-2">
        {errors.slice(0, SHOWN).map((error) => {
          const kind = t(`sync.entities.${error.entityType}`, {
            defaultValue: error.entityType,
          });
          return (
            <div
              key={`${error.entityType}:${error.syncId}`}
              role="listitem"
              className="flex items-start gap-2"
            >
              <AlertIcon className="mt-1 shrink-0 text-error" />
              <div className="flex min-w-0 flex-col">
                <span className="break-words text-normal text-fg">
                  {error.name ? `${kind} | ${error.name}` : kind}
                </span>
                <span className="break-words text-small text-fg-dim">
                  {t(`sync.errorReasons.${error.reason}`, {
                    defaultValue: error.reason ?? "",
                  })}
                </span>
              </div>
            </div>
          );
        })}
      </div>
      <NotShown count={errors.length} />
    </Section>
  );
}
