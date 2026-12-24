import { useId } from "react";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { ErrorLine, FormRow } from "@/components/form-row";
import { ChevronDownIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { ToolbarSelect } from "@/components/panel-layout";
import { Switch } from "@/components/switch";
import {
  SEVERITIES,
  type ChannelSummary,
  type Severity,
} from "../../../types/alerts/types.js";
import type { RuleInput } from "./api";
import { sourceLabel } from "./format";

const CUSTOM = "__custom";
const EVERY = [0, 5, 15, 30, 60, 240];
const TIMES = [1, 2, 3, 5, 10, 20];
const NOWHERE = "0";

/** The list, with a saved value another client set. */
const including = (list: number[], value: number) =>
  list.includes(value) ? list : [...list, value].sort((a, b) => a - b);

/** The choices for "about": everything, each source, each kind seen. */
export function matchOptions(categories: string[]): string[] {
  const sources = new Set<string>();
  for (const category of categories) {
    const dot = category.indexOf(".");
    if (dot > 0) sources.add(`${category.slice(0, dot)}.*`);
  }
  return [...new Set(["*", ...[...sources].sort(), ...[...categories].sort()])];
}

/**
 * A delivery rule as one sentence: send alerts of at least this severity,
 * about these kinds, to these channels.
 */
export function RuleForm({
  draft,
  onChange,
  channels,
  categories,
  customMatch,
  onCustomMatch,
  error,
}: {
  draft: RuleInput;
  onChange: (draft: RuleInput) => void;
  channels: ChannelSummary[];
  categories: string[];
  /** Typing a pattern instead of picking one. */
  customMatch: boolean;
  onCustomMatch: (custom: boolean) => void;
  error?: string | null;
}) {
  const { t } = useTranslation();
  const id = useId();
  const set = <K extends keyof RuleInput>(key: K, value: RuleInput[K]) =>
    onChange({ ...draft, [key]: value });
  const options = matchOptions(categories);
  const known = options.includes(draft.match);
  const matchLabel = (value: string) => {
    if (value === "*") return t("rules.everything");
    if (value.endsWith(".*"))
      return t("rules.allFrom", { source: sourceLabel(value.slice(0, -2), t) });
    return value;
  };
  const picked = channels.filter((channel) =>
    draft.channelIds.includes(channel.id),
  );

  return (
    <div className="flex flex-col gap-4 p-4">
      <div
        className="flex flex-wrap items-center gap-2 text-medium"
        data-testid="rule-sentence"
      >
        <span>{t("rules.sentenceSend")}</span>
        <ToolbarSelect<Severity>
          label={t("rules.minSeverity")}
          value={draft.minSeverity}
          onChange={(value) => set("minSeverity", value)}
          options={SEVERITIES.filter((value) => value !== "success").map(
            (value) => ({ value, label: t(`severity.${value}`) }),
          )}
        />
        <span>{t("rules.sentenceAbout")}</span>
        <ToolbarSelect
          label={t("rules.match")}
          value={customMatch || !known ? CUSTOM : draft.match}
          onChange={(value) => {
            if (value === CUSTOM) {
              onCustomMatch(true);
              return;
            }
            onCustomMatch(false);
            set("match", value);
          }}
          options={[
            ...options.map((value) => ({ value, label: matchLabel(value) })),
            { value: CUSTOM, label: t("rules.customMatch") },
          ]}
        />
        <span>{t("rules.sentenceTo")}</span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button>
              <span className="max-w-form-label truncate">
                {picked.length === 0
                  ? t("rules.pickChannels")
                  : picked.map((channel) => channel.name).join(", ")}
              </span>
              <ChevronDownIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {channels.map((channel) => (
              <DropdownMenuCheckboxItem
                key={channel.id}
                checked={draft.channelIds.includes(channel.id)}
                onSelect={(event) => event.preventDefault()}
                onCheckedChange={(checked) =>
                  set(
                    "channelIds",
                    checked
                      ? [...new Set([...draft.channelIds, channel.id])]
                      : draft.channelIds.filter(
                          (entry) => entry !== channel.id,
                        ),
                  )
                }
              >
                {channel.name}
                <span className="ms-auto ps-3 text-fg-dim">
                  {t(`channels.types.${channel.type}`)}
                </span>
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {error && <ErrorLine>{error}</ErrorLine>}
      {(customMatch || !known) && (
        <FormRow
          label={t("rules.match")}
          hint={t("rules.matchHint")}
          htmlFor={`${id}-match`}
        >
          <Input
            id={`${id}-match`}
            value={draft.match}
            onChange={(event) => set("match", event.target.value)}
            placeholder="*"
            className="font-mono"
          />
        </FormRow>
      )}
      <FormRow label={t("rules.name")} htmlFor={`${id}-name`}>
        <Input
          id={`${id}-name`}
          value={draft.name}
          onChange={(event) => set("name", event.target.value)}
        />
      </FormRow>
      <FormRow label={t("rules.repeat")} hint={t("rules.repeatHint")}>
        <ToolbarSelect
          label={t("rules.repeat")}
          value={String(draft.repeatMinutes)}
          onChange={(value) => {
            const minutes = Number(value);
            onChange({
              ...draft,
              repeatMinutes: minutes,
              repeatCount: minutes ? draft.repeatCount || 3 : 0,
              escalateChannelId: minutes ? draft.escalateChannelId : null,
            });
          }}
          options={including(EVERY, draft.repeatMinutes).map((minutes) => ({
            value: String(minutes),
            label: minutes
              ? t("rules.everyMinutes", { count: minutes })
              : t("rules.repeatOff"),
          }))}
          className="self-start"
        />
      </FormRow>
      {draft.repeatMinutes > 0 && (
        <>
          <FormRow label={t("rules.repeatCount")}>
            <ToolbarSelect
              label={t("rules.repeatCount")}
              value={String(draft.repeatCount)}
              onChange={(value) => set("repeatCount", Number(value))}
              options={including(TIMES, draft.repeatCount).map((count) => ({
                value: String(count),
                label: t("rules.times", { count }),
              }))}
              className="self-start"
            />
          </FormRow>
          <FormRow label={t("rules.escalate")} hint={t("rules.escalateHint")}>
            <ToolbarSelect
              label={t("rules.escalate")}
              value={String(draft.escalateChannelId ?? NOWHERE)}
              onChange={(value) =>
                set(
                  "escalateChannelId",
                  value === NOWHERE ? null : Number(value),
                )
              }
              options={[
                { value: NOWHERE, label: t("rules.escalateNone") },
                ...channels.map((channel) => ({
                  value: String(channel.id),
                  label: channel.name,
                })),
              ]}
              className="self-start"
            />
          </FormRow>
        </>
      )}
      <FormRow label={t("rules.enabled")}>
        <span className="flex min-h-control items-center">
          <Switch
            checked={draft.enabled}
            onCheckedChange={(checked) => set("enabled", checked)}
            aria-label={t("rules.enabled")}
          />
        </span>
      </FormRow>
    </div>
  );
}
