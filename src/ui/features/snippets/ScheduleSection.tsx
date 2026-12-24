import { formatDateTime } from "@/lib/format";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { ErrorLine, SectionHeading } from "@/components/form-row";
import { PlusIcon } from "@/components/icons";
import { ListBadge } from "@/components/list";
import { RowMenuButton } from "@/components/row-actions";
import { StatusBadge } from "@/components/status";
import { Switch } from "@/components/switch";
import { useConfirm } from "@/components/surface/surface-scope";
import { apiErrorMessage } from "@/lib/error-message";
import type { SnippetSchedule } from "../../../types/snippets/schedules.js";
import { repeatText, targetText } from "./schedule-text";
import type { SnippetsApi } from "./snippets-api";
import "@/i18n/parts/snippet-schedule";

/** The person's own schedules for one snippet. */
export function ScheduleSection({
  snippetId,
  client,
  onEdit,
}: {
  snippetId: number;
  client: SnippetsApi;
  onEdit: (schedule: SnippetSchedule | null) => void;
}) {
  // The part's strings are core's, not in the feature's own namespace.
  const { t } = useTranslation("translation", {
    keyPrefix: "features.snippets",
  });
  const confirm = useConfirm();
  const [schedules, setSchedules] = useState<SnippetSchedule[] | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const result = await client.listSchedules(snippetId);
      setSchedules(result.schedules ?? []);
    } catch (err) {
      setError(apiErrorMessage(err, t("loadFailed")));
    }
  }, [client, snippetId, t]);

  useEffect(() => {
    setSchedules(null);
    setError("");
    void load();
  }, [load]);

  async function change(action: () => Promise<unknown>) {
    setError("");
    try {
      await action();
    } catch (err) {
      setError(apiErrorMessage(err, t("schedule.failed")));
    }
    await load();
  }

  async function remove(schedule: SnippetSchedule) {
    const ok = await confirm({
      title: t("schedule.deleteAsk"),
      confirmLabel: t("delete"),
      cancelLabel: t("cancel"),
    });
    if (!ok) return;
    await change(() => client.deleteSchedule(schedule.id));
  }

  return (
    <>
      <SectionHeading
        title={t("schedule.title")}
        actions={
          <Button variant="ghost" onClick={() => onEdit(null)}>
            <PlusIcon />
            {t("schedule.add")}
          </Button>
        }
      />
      {error && <ErrorLine>{error}</ErrorLine>}
      {schedules?.length === 0 && (
        <p className="text-normal text-fg-dim">{t("schedule.none")}</p>
      )}
      {schedules?.map((schedule) => (
        <div
          key={schedule.id}
          data-testid="schedule-row"
          className="flex min-w-0 items-start gap-2"
        >
          <Switch
            aria-label={t("schedule.enabled")}
            checked={schedule.enabled}
            onCheckedChange={(enabled) =>
              void change(() =>
                client.updateSchedule(schedule.id, { ...schedule, enabled }),
              )
            }
          />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-normal text-fg">
              {repeatText(schedule.repeat, t)} |{" "}
              {targetText(schedule.target, t)}
            </span>
            <span className="text-small text-fg-dim">
              {schedule.nextRunAt
                ? t("schedule.next", {
                    date: formatDateTime(schedule.nextRunAt),
                  })
                : t("schedule.off")}
            </span>
            {schedule.lastState === "failed" && (
              <ErrorLine className="break-words">
                {t("schedule.lastFailed", { reason: schedule.lastError })}
              </ErrorLine>
            )}
            {schedule.lastState === "ok" && (
              <StatusBadge tone="ok">{t("schedule.lastOk")}</StatusBadge>
            )}
            {schedule.newerVersion && (
              <span className="flex flex-wrap items-center gap-2">
                <ListBadge>{t("schedule.newer")}</ListBadge>
                <Button
                  onClick={() =>
                    void change(() => client.useLatestSchedule(schedule.id))
                  }
                >
                  {t("schedule.useLatest")}
                </Button>
              </span>
            )}
          </div>
          <RowMenuButton
            actions={[
              {
                id: "edit",
                label: t("schedule.edit"),
                onSelect: () => onEdit(schedule),
              },
              {
                id: "delete",
                label: t("schedule.delete"),
                danger: true,
                onSelect: () => void remove(schedule),
              },
            ]}
          />
        </div>
      ))}
    </>
  );
}
