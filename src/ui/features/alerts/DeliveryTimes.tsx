import { timeZone } from "@/lib/format";
import { useId } from "react";
import { useTranslation } from "@/app-api";
import { FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { ToolbarSelect } from "@/components/panel-layout";
import { Switch } from "@/components/switch";
import type {
  SummarySettings,
  WeeklyWindow,
} from "../../../types/alerts/types.js";
import { WindowFields, ZoneRow } from "./schedule-fields";
import { dayName } from "@/features/alerts/schedule-text.js";

export function SwitchRow({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <FormRow label={label} hint={hint}>
      <span className="flex min-h-control items-center">
        <Switch
          checked={checked}
          onCheckedChange={onChange}
          aria-label={label}
        />
      </span>
    </FormRow>
  );
}

type Every = "off" | SummarySettings["every"];

const newQuiet = (): WeeklyWindow => ({
  days: [0, 1, 2, 3, 4, 5, 6],
  from: "22:00",
  to: "07:00",
  zone: timeZone(),
});

const newSummary = (every: SummarySettings["every"]): SummarySettings => ({
  every,
  day: 1,
  time: "08:00",
  zone: timeZone(),
  urgent: true,
  sendEmpty: false,
});

/** When a channel is quiet, and whether it gets a summary instead. */
export function DeliveryTimes({
  quiet,
  summary,
  onQuiet,
  onSummary,
}: {
  quiet: WeeklyWindow | null;
  summary: SummarySettings | null;
  onQuiet: (quiet: WeeklyWindow | null) => void;
  onSummary: (summary: SummarySettings | null) => void;
}) {
  const { t, language } = useTranslation();
  const id = useId();
  return (
    <>
      <SwitchRow
        label={t("channels.quiet")}
        hint={t("channels.quietHint")}
        checked={quiet !== null}
        onChange={(on) => onQuiet(on ? newQuiet() : null)}
      />
      {quiet && <WindowFields value={quiet} onChange={onQuiet} />}
      <FormRow label={t("channels.summary")} hint={t("channels.summaryHint")}>
        <ToolbarSelect<Every>
          label={t("channels.summary")}
          value={summary?.every ?? "off"}
          onChange={(every) =>
            onSummary(
              every === "off"
                ? null
                : summary
                  ? { ...summary, every }
                  : newSummary(every),
            )
          }
          options={(["off", "daily", "weekly"] as const).map((value) => ({
            value,
            label: t(`channels.summaries.${value}`),
          }))}
          className="self-start"
        />
      </FormRow>
      {summary && (
        <>
          {summary.every === "weekly" && (
            <FormRow label={t("channels.summaryDay")}>
              <ToolbarSelect
                label={t("channels.summaryDay")}
                value={String(summary.day)}
                onChange={(day) => onSummary({ ...summary, day: Number(day) })}
                options={[0, 1, 2, 3, 4, 5, 6].map((day) => ({
                  value: String(day),
                  label: dayName(day, language, "long"),
                }))}
                className="self-start"
              />
            </FormRow>
          )}
          <FormRow label={t("channels.summaryTime")} htmlFor={`${id}-time`}>
            <Input
              id={`${id}-time`}
              type="time"
              value={summary.time}
              onChange={(event) =>
                onSummary({ ...summary, time: event.target.value })
              }
            />
          </FormRow>
          <ZoneRow
            value={summary.zone}
            onChange={(zone) => onSummary({ ...summary, zone })}
          />
          <SwitchRow
            label={t("channels.summaryUrgent")}
            checked={summary.urgent}
            onChange={(urgent) => onSummary({ ...summary, urgent })}
          />
          <SwitchRow
            label={t("channels.summaryEmpty")}
            checked={summary.sendEmpty}
            onChange={(sendEmpty) => onSummary({ ...summary, sendEmpty })}
          />
        </>
      )}
    </>
  );
}
