import { timeZone } from "@/lib/format";
import { useState } from "react";
import { useHosts } from "@/app-api";
import { useTranslation } from "react-i18next";
import { Button, ButtonGroup } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
import { FormPage } from "@/components/form-page";
import { ErrorLine, FormRow } from "@/components/form-row";
import { useConfirm } from "@/components/surface/surface-hooks";
import { askCareful } from "@/components/surface/careful-confirm";
import { HostPicker } from "./HostPicker";
import { Input } from "@/components/input";
import { AdvancedBlock, SectionCard } from "@/components/section-card";
import { Select } from "@/components/select";
import { apiErrorMessage } from "@/lib/error-message";
import {
  DEFAULT_TIME_LIMIT_MINUTES,
  MAX_TIME_LIMIT_MINUTES,
  MIN_SCHEDULE_MINUTES,
  type ScheduleRepeat,
  type ScheduleTarget,
  type SnippetSchedule,
} from "../../../types/snippets/schedules.js";
import { extractSnippetInputs } from "../../../types/snippets/variables.js";
import type { SnippetsApi } from "./snippets-api";
import type { Snippet } from "./types";

type Kind = ScheduleRepeat["kind"];
const KINDS: Kind[] = ["every", "hourly", "daily", "weekly"];
const DAYS = [1, 2, 3, 4, 5, 6, 0];

const two = (value: number) => String(value).padStart(2, "0");

/** A folder and every folder above it, from "a / b". */
function withParents(folder: string): string[] {
  const parts = folder.split(" / ");
  return parts.map((_, index) => parts.slice(0, index + 1).join(" / "));
}

/** Add or change one schedule of a snippet. */
export function ScheduleForm({
  snippet,
  schedule,
  client,
  onBack,
}: {
  snippet: Snippet;
  schedule: SnippetSchedule | null;
  client: SnippetsApi;
  onBack: () => void;
}) {
  // The part's strings are core's, not in the feature's own namespace.
  const { t } = useTranslation("translation", {
    keyPrefix: "features.snippets",
  });
  const { hosts } = useHosts();
  const confirm = useConfirm();
  const repeat = schedule?.repeat;
  const [kind, setKind] = useState<Kind>(repeat?.kind ?? "daily");
  const [minutes, setMinutes] = useState(
    String(repeat?.kind === "every" ? repeat.minutes : 15),
  );
  const [minute, setMinute] = useState(
    String(repeat?.kind === "hourly" ? repeat.minute : 0),
  );
  const [time, setTime] = useState(
    repeat?.kind === "daily" || repeat?.kind === "weekly"
      ? `${two(repeat.hour)}:${two(repeat.minute)}`
      : "03:00",
  );
  const [days, setDays] = useState<number[]>(
    repeat?.kind === "weekly" ? repeat.days : [1],
  );
  const [line, setLine] = useState(repeat?.kind === "cron" ? repeat.line : "");

  const target = schedule?.target;
  const [targetType, setTargetType] = useState<ScheduleTarget["type"]>(
    target?.type ?? "hosts",
  );
  const [hostIds, setHostIds] = useState<number[]>(
    target?.type === "hosts" ? target.hostIds : [],
  );
  const [folder, setFolder] = useState(
    target?.type === "folder" ? target.folder : "",
  );
  const [tag, setTag] = useState(target?.type === "tag" ? target.tag : "");

  const [values, setValues] = useState<Record<string, string>>(
    schedule?.inputValues ?? {},
  );
  const [timeLimit, setTimeLimit] = useState(
    String(schedule?.timeLimitMinutes ?? DEFAULT_TIME_LIMIT_MINUTES),
  );
  const [zone] = useState(() => schedule?.zone ?? timeZone());
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const inputs = extractSnippetInputs(snippet.content);
  const folders = Array.from(
    new Set(
      hosts.flatMap((host) => (host.folder ? withParents(host.folder) : [])),
    ),
  ).sort((a, b) => a.localeCompare(b));
  const tags = Array.from(
    new Set(hosts.flatMap((host) => host.tags ?? [])),
  ).sort((a, b) => a.localeCompare(b));

  function readRepeat(): ScheduleRepeat {
    const [hour, at] = time.split(":").map(Number);
    if (kind === "every") return { kind, minutes: Number(minutes) };
    if (kind === "hourly") return { kind, minute: Number(minute) };
    if (kind === "daily") return { kind, hour, minute: at };
    if (kind === "weekly") return { kind, days, hour, minute: at };
    return { kind, line: line.trim() };
  }

  function readTarget(): ScheduleTarget {
    if (targetType === "folder") return { type: targetType, folder };
    if (targetType === "tag") return { type: targetType, tag };
    return { type: "hosts", hostIds };
  }

  function targetHostIds(): (number | string)[] {
    if (targetType === "hosts") return hostIds;
    return hosts
      .filter((host) =>
        targetType === "tag"
          ? host.tags?.includes(tag)
          : !!host.folder && withParents(host.folder).includes(folder),
      )
      .map((host) => host.id);
  }

  function problem(): string {
    if (targetType === "hosts" && hostIds.length === 0) {
      return t("schedule.pickHosts");
    }
    if (targetType === "folder" && !folder) return t("schedule.folder");
    if (targetType === "tag" && !tag) return t("schedule.tag");
    if (kind === "weekly" && days.length === 0) return t("schedule.pickDay");
    if (inputs.some((input) => !values[input.key]?.trim())) {
      return t("schedule.fillInputs");
    }
    return "";
  }

  async function save() {
    const wrong = problem();
    if (wrong) return setError(wrong);
    // It runs on its own later, so this is the only time to ask.
    const question = {
      title: t("schedule.carefulTitle", { name: snippet.name }),
      confirmLabel: t("schedule.save"),
      destructive: false,
    };
    if (!(await askCareful(confirm, targetHostIds(), question))) return;
    setSaving(true);
    setError("");
    const body = {
      snippetId: snippet.id,
      target: readTarget(),
      repeat: readRepeat(),
      zone,
      inputValues: values,
      timeLimitMinutes: Number(timeLimit),
      enabled: schedule?.enabled ?? true,
    };
    try {
      if (schedule) await client.updateSchedule(schedule.id, body);
      else await client.createSchedule(body);
      onBack();
    } catch (err) {
      setError(apiErrorMessage(err, t("schedule.failed")));
      setSaving(false);
    }
  }

  return (
    <FormPage
      title={
        schedule
          ? t("schedule.edit")
          : t("schedule.new", { name: snippet.name })
      }
      subPage
      onCancel={onBack}
      actions={
        <Button variant="primary" busy={saving} onClick={() => void save()}>
          {t("schedule.save")}
        </Button>
      }
      status={error ? <ErrorLine>{error}</ErrorLine> : undefined}
      end={
        <Button variant="ghost" disabled={saving} onClick={onBack}>
          {t("cancel")}
        </Button>
      }
    >
      <SectionCard title={t("schedule.when")}>
        <FormRow label={t("schedule.repeat")}>
          <Select
            aria-label={t("schedule.repeat")}
            value={kind}
            onValueChange={(next) => setKind(next as Kind)}
            options={[...KINDS, ...(kind === "cron" ? ["cron"] : [])].map(
              (value) => ({ value, label: t(`schedule.${value}`) }),
            )}
          />
        </FormRow>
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
              value={minutes}
              onChange={(e) => setMinutes(e.target.value)}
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
              value={minute}
              onChange={(e) => setMinute(e.target.value)}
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
                      setDays((prev) =>
                        on === true
                          ? [...prev, day].sort((a, b) => a - b)
                          : prev.filter((other) => other !== day),
                      )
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
              value={time}
              onChange={(e) => setTime(e.target.value)}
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
              value={line}
              placeholder="0 3 * * 1-5"
              className="font-mono"
              onChange={(e) => setLine(e.target.value)}
            />
          </FormRow>
        )}
        <p className="text-small text-fg-dim">{t("schedule.zone", { zone })}</p>
        <AdvancedBlock>
          <FormRow label={t("schedule.writtenAs")}>
            <ButtonGroup
              label={t("schedule.writtenAs")}
              value={kind === "cron" ? "cron" : "simple"}
              onChange={(next) => setKind(next === "cron" ? "cron" : "daily")}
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
              onChange={(e) => setTimeLimit(e.target.value)}
            />
          </FormRow>
        </AdvancedBlock>
      </SectionCard>
      <SectionCard title={t("schedule.where")}>
        <FormRow
          label={t("schedule.target")}
          hint={targetType === "hosts" ? undefined : t("schedule.lookup")}
        >
          <ButtonGroup
            label={t("schedule.target")}
            value={targetType}
            onChange={(next) => setTargetType(next as ScheduleTarget["type"])}
            items={[
              { value: "hosts", label: t("schedule.targetHosts") },
              { value: "folder", label: t("schedule.targetFolder") },
              { value: "tag", label: t("schedule.targetTag") },
            ]}
          />
        </FormRow>
        {targetType === "hosts" && (
          <HostPicker
            label={t("schedule.targetHosts")}
            value={hostIds}
            onChange={setHostIds}
          />
        )}
        {targetType === "folder" && (
          <FormRow label={t("schedule.folder")}>
            <Select
              aria-label={t("schedule.folder")}
              value={folder}
              onValueChange={setFolder}
              options={folders.map((name) => ({ value: name, label: name }))}
            />
          </FormRow>
        )}
        {targetType === "tag" && (
          <FormRow label={t("schedule.tag")}>
            <Select
              aria-label={t("schedule.tag")}
              value={tag}
              onValueChange={setTag}
              options={tags.map((name) => ({ value: name, label: name }))}
            />
          </FormRow>
        )}
      </SectionCard>
      {inputs.length > 0 && (
        <SectionCard title={t("schedule.inputs")}>
          {inputs.map((input) => (
            <FormRow
              key={input.key}
              label={input.label}
              htmlFor={`schedule-${input.key}`}
            >
              <Input
                id={`schedule-${input.key}`}
                value={values[input.key] ?? ""}
                onChange={(e) =>
                  setValues((prev) => ({
                    ...prev,
                    [input.key]: e.target.value,
                  }))
                }
              />
            </FormRow>
          ))}
        </SectionCard>
      )}
    </FormPage>
  );
}
