import { useId } from "react";
import { useTranslation } from "@/app-api";
import { Checkbox } from "@/components/checkbox";
import { FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { ToolbarSelect } from "@/components/panel-layout";
import type { WeeklyWindow } from "../../../types/alerts/types.js";

export const browserZone = () =>
  Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

const WEEK = [0, 1, 2, 3, 4, 5, 6];

/** "Sunday" in the user's language; 0 is Sunday. */
export function dayName(
  day: number,
  language: string,
  width: "short" | "long" = "short",
): string {
  return new Intl.DateTimeFormat(language, {
    weekday: width,
    timeZone: "UTC",
  }).format(new Date(Date.UTC(1970, 0, 4 + day)));
}

/** "Sun, Sat 02:00 to 04:00" */
export function windowText(
  window: WeeklyWindow,
  language: string,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  const days =
    window.days.length === 7
      ? t("schedule.everyDay")
      : window.days.map((day) => dayName(day, language)).join(", ");
  return t("schedule.window", { days, from: window.from, to: window.to });
}

/** The days, start, end and time zone of a repeating time. */
export function WindowFields({
  value,
  onChange,
}: {
  value: WeeklyWindow;
  onChange: (value: WeeklyWindow) => void;
}) {
  const { t, language } = useTranslation();
  const id = useId();
  const toggle = (day: number, on: boolean) =>
    onChange({
      ...value,
      days: on
        ? [...value.days, day].sort((a, b) => a - b)
        : value.days.filter((entry) => entry !== day),
    });
  return (
    <>
      <FormRow label={t("schedule.days")}>
        <div className="flex min-h-control flex-wrap items-center gap-3">
          {WEEK.map((day) => (
            <label key={day} className="flex items-center gap-1">
              <Checkbox
                checked={value.days.includes(day)}
                onCheckedChange={(checked) => toggle(day, checked === true)}
                aria-label={dayName(day, language, "long")}
              />
              {dayName(day, language)}
            </label>
          ))}
        </div>
      </FormRow>
      <FormRow label={t("schedule.from")} htmlFor={`${id}-from`}>
        <Input
          id={`${id}-from`}
          type="time"
          value={value.from}
          onChange={(event) => onChange({ ...value, from: event.target.value })}
        />
      </FormRow>
      <FormRow label={t("schedule.to")} htmlFor={`${id}-to`}>
        <Input
          id={`${id}-to`}
          type="time"
          value={value.to}
          onChange={(event) => onChange({ ...value, to: event.target.value })}
        />
      </FormRow>
      <ZoneRow
        value={value.zone}
        onChange={(zone) => onChange({ ...value, zone })}
      />
    </>
  );
}

export function ZoneRow({
  value,
  onChange,
}: {
  value: string;
  onChange: (zone: string) => void;
}) {
  const { t } = useTranslation();
  const zones = Intl.supportedValuesOf?.("timeZone") ?? [];
  const options = (zones.includes(value) ? zones : [value, ...zones]).map(
    (zone) => ({ value: zone, label: zone }),
  );
  return (
    <FormRow label={t("schedule.zone")}>
      <ToolbarSelect
        label={t("schedule.zone")}
        value={value}
        onChange={onChange}
        options={options}
        className="self-start"
      />
    </FormRow>
  );
}
