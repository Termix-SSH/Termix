import { useTranslation } from "react-i18next";
import { ButtonGroup } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
import { FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { AdvancedBlock, SectionCard } from "@/components/section-card";
import { Select } from "@/components/select";
import {
  MAX_TIME_LIMIT_MINUTES,
  MIN_SCHEDULE_MINUTES,
} from "../../../types/snippets/schedules.js";
import type { Kind, RepeatDraft } from "./schedule-draft";

const KINDS: Kind[] = ["every", "hourly", "daily", "weekly"];
const DAYS = [1, 2, 3, 4, 5, 6, 0];

type Change = (change: Partial<RepeatDraft>) => void;

/** How often a schedule runs, and how long one run may take. */
export function ScheduleWhen({
  repeat,
  onChange,
  zone,
  timeLimit,
  onTimeLimitChange,
}: {
  repeat: RepeatDraft;
  onChange: Change;
  zone: string;
  timeLimit: string;
  onTimeLimitChange: (value: string) => void;
}) {
  const { t } = useTranslation("translation", {
    keyPrefix: "features.snippets",
  });
  const { kind } = repeat;
  return (
    <SectionCard title={t("schedule.when")}>
      <FormRow label={t("schedule.repeat")}>
        <Select
          aria-label={t("schedule.repeat")}
          value={kind}
          onValueChange={(next) => onChange({ kind: next as Kind })}
          options={[...KINDS, ...(kind === "cron" ? ["cron"] : [])].map(
            (value) => ({ value, label: t(`schedule.${value}`) }),
          )}
        />
      </FormRow>
      <RepeatFields repeat={repeat} onChange={onChange} />
      <p className="text-small text-fg-dim">{t("schedule.zone", { zone })}</p>
      <AdvancedBlock>
        <FormRow label={t("schedule.writtenAs")}>
          <ButtonGroup
            label={t("schedule.writtenAs")}
            value={kind === "cron" ? "cron" : "simple"}
            onChange={(next) =>
              onChange({ kind: next === "cron" ? "cron" : "daily" })
            }
            items={[
              { value: "simple", label: t("schedule.simple") },
              { value: "cron", label: t("schedule.cron") },
            ]}
          />
        </FormRow>
        <FormRow
          label={t("schedule.timeLimit")}
          htmlFor="schedule-limit"
          hint={t("schedule.timeLimitHint")}
        >
          <Input
            id="schedule-limit"
            type="number"
            min={1}
            max={MAX_TIME_LIMIT_MINUTES}
            value={timeLimit}
            onChange={(e) => onTimeLimitChange(e.target.value)}
          />
        </FormRow>
      </AdvancedBlock>
    </SectionCard>
  );
}

/** The fields of the chosen kind of repeat. */
function RepeatFields({
  repeat,
  onChange,
}: {
  repeat: RepeatDraft;
  onChange: Change;
}) {
  const { t } = useTranslation("translation", {
    keyPrefix: "features.snippets",
  });
  const { kind, days } = repeat;
  return (
    <>
      {kind === "every" && (
        <FormRow
          label={t("schedule.minutes")}
          htmlFor="schedule-minutes"
          hint={t("schedule.minutesHint")}
        >
          <Input
            id="schedule-minutes"
            type="number"
            min={MIN_SCHEDULE_MINUTES}
            value={repeat.minutes}
            onChange={(e) => onChange({ minutes: e.target.value })}
          />
        </FormRow>
      )}
      {kind === "hourly" && (
        <FormRow label={t("schedule.minute")} htmlFor="schedule-minute">
          <Input
            id="schedule-minute"
            type="number"
            min={0}
            max={59}
            value={repeat.minute}
            onChange={(e) => onChange({ minute: e.target.value })}
          />
        </FormRow>
      )}
      {kind === "weekly" && (
        <FormRow label={t("schedule.days")}>
          <div className="flex flex-wrap gap-3">
            {DAYS.map((day) => (
              <label
                key={day}
                className="flex items-center gap-1 text-normal text-fg"
              >
                <Checkbox
                  checked={days.includes(day)}
                  onCheckedChange={(on) =>
                    onChange({
                      days:
                        on === true
                          ? [...days, day].sort((a, b) => a - b)
                          : days.filter((other) => other !== day),
                    })
                  }
                />
                {t(`schedule.day.${day}`)}
              </label>
            ))}
          </div>
        </FormRow>
      )}
      {(kind === "daily" || kind === "weekly") && (
        <FormRow label={t("schedule.time")} htmlFor="schedule-time">
          <Input
            id="schedule-time"
            type="time"
            value={repeat.time}
            onChange={(e) => onChange({ time: e.target.value })}
          />
        </FormRow>
      )}
      {kind === "cron" && (
        <FormRow
          label={t("schedule.cronLine")}
          htmlFor="schedule-cron"
          hint={t("schedule.cronHint")}
        >
          <Input
            id="schedule-cron"
            value={repeat.line}
            placeholder="0 3 * * 1-5"
            className="font-mono"
            onChange={(e) => onChange({ line: e.target.value })}
          />
        </FormRow>
      )}
    </>
  );
}
