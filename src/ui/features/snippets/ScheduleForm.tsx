import { timeZone } from "@/lib/format";
import { useState } from "react";
import { useHosts } from "@/app-api";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { FormPage } from "@/components/form-page";
import { ErrorLine, FormRow } from "@/components/form-row";
import { useConfirm } from "@/components/surface/surface-hooks";
import { askCareful } from "@/components/surface/careful-confirm";
import { Input } from "@/components/input";
import { SectionCard } from "@/components/section-card";
import { apiErrorMessage } from "@/lib/error-message";
import {
  DEFAULT_TIME_LIMIT_MINUTES,
  type SnippetSchedule,
} from "../../../types/snippets/schedules.js";
import { extractSnippetInputs } from "../../../types/snippets/variables.js";
import {
  missingPart,
  repeatDraft,
  targetDraft,
  targetHostIds,
  toRepeat,
  toTarget,
} from "./schedule-draft";
import { ScheduleWhen } from "./ScheduleWhen";
import { ScheduleWhere } from "./ScheduleWhere";
import type { SnippetsApi } from "./snippets-api";
import type { Snippet } from "./types";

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
  const [repeat, setRepeat] = useState(() => repeatDraft(schedule?.repeat));
  const [target, setTarget] = useState(() => targetDraft(schedule?.target));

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

  async function save() {
    const keys = inputs.map((input) => input.key);
    const missing = missingPart(repeat, target, keys, values);
    if (missing) return setError(t(missing));
    // It runs on its own later, so this is the only time to ask.
    const question = {
      title: t("schedule.carefulTitle", { name: snippet.name }),
      confirmLabel: t("schedule.save"),
      destructive: false,
    };
    if (!(await askCareful(confirm, targetHostIds(target, hosts), question)))
      return;
    setSaving(true);
    setError("");
    const body = {
      snippetId: snippet.id,
      target: toTarget(target),
      repeat: toRepeat(repeat),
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
      <ScheduleWhen
        repeat={repeat}
        onChange={(change) =>
          setRepeat((current) => ({ ...current, ...change }))
        }
        zone={zone}
        timeLimit={timeLimit}
        onTimeLimitChange={setTimeLimit}
      />
      <ScheduleWhere
        target={target}
        onChange={(change) =>
          setTarget((current) => ({ ...current, ...change }))
        }
      />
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
