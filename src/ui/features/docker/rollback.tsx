import { formatDate } from "@/lib/format";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { HistoryIcon } from "@/components/icons";
import { Pane } from "@/components/pane";
import type { Rollbacks } from "@/features/docker/use-rollbacks";
import { useCanChange } from "./can-change";

/** On a container that was updated: what is kept, and the way back. */
export function RollbackBand({
  name,
  rollbacks,
}: {
  name: string;
  rollbacks: Rollbacks;
}) {
  const { t } = useTranslation();
  const canChange = useCanChange();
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
      {canChange && (
        <>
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
        </>
      )}
    </Pane>
  );
}
