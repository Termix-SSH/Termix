import { useTranslation } from "react-i18next";
import { SelectField, SwitchRow } from "@/components/form-fields";
import { SyncIcon } from "@/components/icons";
import { SectionCard } from "@/components/section-card";
import type { SourceOnGone } from "@/types/host-sources";
import type { ChangeSourceSettings, SourceSettings } from "./source-settings";

const INTERVALS = [15, 30, 60, 360, 720, 1440];

/** How often the source is read again, and what happens to what is gone. */
export function SourceSync({
  settings,
  change,
}: {
  settings: SourceSettings;
  change: ChangeSourceSettings;
}) {
  const { t } = useTranslation();
  const { keepInSync, intervalMinutes, onGone } = settings;
  const intervals = INTERVALS.includes(intervalMinutes)
    ? INTERVALS
    : [...INTERVALS, intervalMinutes].sort((a, b) => a - b);
  const label = (minutes: number) =>
    minutes % 60 === 0
      ? t("hostSources.everyHours", { count: minutes / 60 })
      : t("hostSources.everyMinutes", { count: minutes });

  return (
    <SectionCard title={t("hostSources.sync")} icon={<SyncIcon />}>
      <SwitchRow
        label={t("hostSources.keepInSync")}
        description={t("hostSources.keepInSyncHint")}
        checked={keepInSync}
        onChange={(value) => change({ keepInSync: value })}
      />
      {keepInSync && (
        <SelectField
          label={t("hostSources.interval")}
          value={String(intervalMinutes)}
          onChange={(value) => change({ intervalMinutes: Number(value) })}
          options={intervals.map((minutes) => ({
            value: String(minutes),
            label: label(minutes),
          }))}
        />
      )}
      <SelectField
        label={t("hostSources.gone.label")}
        hint={
          onGone === "delete" ? t("hostSources.gone.deleteHint") : undefined
        }
        value={onGone}
        onChange={(value) => change({ onGone: value as SourceOnGone })}
        options={(["keep", "tag", "delete"] as const).map((value) => ({
          value,
          label: t(`hostSources.gone.${value}`),
        }))}
      />
    </SectionCard>
  );
}
