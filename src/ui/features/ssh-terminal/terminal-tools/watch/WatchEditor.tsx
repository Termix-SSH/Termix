import "@/i18n/parts/terminal-look";
import { useState } from "react";
import { toast } from "sonner";
import { TrashIcon, XIcon } from "@/components/icons";
import { Button } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
import { Input } from "@/components/input";
import { Label } from "@/components/label";
import { Select } from "@/components/select";
import { Switch } from "@/components/switch";
import { useSettings, useTranslation } from "@/app-api";
import { validateWatchRule, type WatchKind, type WatchRule } from "./match";
import {
  isWatchRuleOn,
  removeWatchRuleEverywhere,
  setWatchRule,
  useWatchCount,
} from "./watch-store";
import { getSessionHandle } from "../../session-registry";

import { kit } from "@/components/kit-looks";
import { loadLinearRegex } from "../../lib/linear-regex";
import {
  HIGHLIGHT_COLORS,
  type HighlightColor,
} from "../../../../../types/ssh-terminal/terminal-settings";

const NO_COLOR = "none";

function readRules(value: unknown): WatchRule[] {
  let parsed = value;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return [];
    }
  }
  return Array.isArray(parsed)
    ? parsed.filter(
        (rule): rule is WatchRule =>
          !!rule &&
          typeof rule.id === "string" &&
          typeof rule.name === "string" &&
          ["match", "quiet", "activity", "command"].includes(rule.kind),
      )
    : [];
}

function newRuleId(): string {
  return `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Saved rules with a switch per terminal, and a form to add one. */
export function WatchEditor({
  tabId,
  onClose,
}: {
  tabId: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const settings = useSettings("user");
  useWatchCount(tabId);
  const rules = readRules(settings.values.watchRules);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<WatchKind>("match");
  const [pattern, setPattern] = useState("");
  const [regex, setRegex] = useState(false);
  const [color, setColor] = useState<HighlightColor | "">("");
  const [seconds, setSeconds] = useState("30");
  const [error, setError] = useState<string | null>(null);
  const timed = kind === "quiet" || kind === "command";
  const unmarked = !getSessionHandle(tabId)?.hasCommands?.();

  const secondsLabel = t(
    kind === "command"
      ? "terminalTools.watch.commandSeconds"
      : "terminalTools.watch.seconds",
  );

  function saveRules(next: WatchRule[]) {
    return settings
      .save({ ...settings.values, watchRules: next })
      .then(() => true)
      .catch(() => {
        toast.error(t("terminalTools.watch.saveFailed"));
        return false;
      });
  }

  async function addRule() {
    const rule: WatchRule = {
      id: newRuleId(),
      name: name.trim(),
      kind,
      ...(kind === "match"
        ? { pattern, regex, ...(color ? { color } : {}) }
        : {}),
      ...(timed ? { seconds: Number(seconds) } : {}),
    };
    if (rule.regex) await loadLinearRegex().catch(() => {});
    const problem = validateWatchRule(rule);
    setError(problem);
    if (problem) return;
    void saveRules([...rules, rule]).then((saved) => {
      if (!saved) return;
      setWatchRule(tabId, rule, true);
      setName("");
      setPattern("");
    });
  }

  function describe(rule: WatchRule): string {
    if (rule.kind === "match") {
      return t("terminalTools.watch.describeMatch", {
        pattern: rule.pattern ?? "",
      });
    }
    if (rule.kind === "quiet") {
      return t("terminalTools.watch.describeQuiet", {
        count: rule.seconds ?? 0,
      });
    }
    if (rule.kind === "command") {
      return t("terminalTools.watch.describeCommand", {
        count: rule.seconds ?? 0,
      });
    }
    return t("terminalTools.watch.describeActivity");
  }

  return (
    <div
      data-area="float"
      className={`absolute inset-y-0 inset-e-0 z-50 flex h-fit max-h-full w-side-list max-w-full flex-col gap-2 overflow-y-auto rounded-card p-2 ${kit.float}`}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") onClose();
      }}
    >
      <div className="flex items-center justify-between">
        <span className="text-small font-strong">
          {t("terminalTools.watch.title")}
        </span>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t("terminal.searchClose")}
          onClick={onClose}
        >
          <XIcon />
        </Button>
      </div>
      <p className="text-small text-fg-dim">{t("terminalTools.watch.note")}</p>

      {rules.length > 0 && (
        <div className={`flex flex-col rounded-card ${kit.lineBox}`}>
          {rules.map((rule) => (
            <div
              key={rule.id}
              className={`flex items-center gap-2 px-2 py-1 last:border-0 ${kit.lineBottom}`}
            >
              <Switch
                aria-label={rule.name}
                checked={isWatchRuleOn(tabId, rule.id)}
                onCheckedChange={(on) => setWatchRule(tabId, rule, on)}
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-small">{rule.name}</span>
                <span className="truncate text-small text-fg-dim">
                  {describe(rule)}
                </span>
              </span>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={t("terminalTools.watch.delete")}
                onClick={() => {
                  removeWatchRuleEverywhere(rule);
                  void saveRules(rules.filter((item) => item.id !== rule.id));
                }}
              >
                <TrashIcon />
              </Button>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-col gap-1">
        <Input
          value={name}
          className="h-control"
          placeholder={t("terminalTools.watch.name")}
          aria-label={t("terminalTools.watch.name")}
          onChange={(e) => setName(e.target.value)}
        />
        <Select
          value={kind}
          onValueChange={(v) => setKind(v as WatchKind)}
          aria-label={t("terminalTools.watch.when")}
          contentClassName="z-[140]"
          options={[
            { value: "match", label: t("terminalTools.watch.kindMatch") },
            { value: "quiet", label: t("terminalTools.watch.kindQuiet") },
            {
              value: "activity",
              label: t("terminalTools.watch.kindActivity"),
            },
            { value: "command", label: t("terminalTools.watch.kindCommand") },
          ]}
        />
        {kind === "match" && (
          <>
            <Input
              value={pattern}
              className="h-control font-mono"
              spellCheck={false}
              placeholder={t("terminalTools.watch.pattern")}
              aria-label={t("terminalTools.watch.pattern")}
              onChange={(e) => setPattern(e.target.value)}
            />
            <Label className="flex items-center gap-1 text-small font-normal">
              <Checkbox
                checked={regex}
                onCheckedChange={(next) => setRegex(next === true)}
              />
              {t("terminal.searchRegex")}
            </Label>
            <Select
              value={color || NO_COLOR}
              onValueChange={(value) =>
                setColor(value === NO_COLOR ? "" : (value as HighlightColor))
              }
              aria-label={t("terminalLook.watchColor")}
              contentClassName="z-[140]"
              options={[
                { value: NO_COLOR, label: t("terminalLook.watchNoColor") },
                ...HIGHLIGHT_COLORS.map((value) => ({
                  value,
                  label: t(`terminalLook.highlightColors.${value}`),
                })),
              ]}
            />
          </>
        )}
        {timed && (
          <Input
            value={seconds}
            type="number"
            min={1}
            className="h-control"
            aria-label={secondsLabel}
            placeholder={secondsLabel}
            onChange={(e) => setSeconds(e.target.value)}
          />
        )}
        {kind === "command" && (
          <p className="text-small text-fg-dim">
            {t(
              unmarked
                ? "terminalTools.watch.commandUnmarked"
                : "terminalTools.watch.commandNote",
            )}
          </p>
        )}
        {error && <p className="text-small text-error">{t(error)}</p>}
        <Button size="xs" variant="outline" onClick={() => void addRule()}>
          {t("terminalTools.watch.add")}
        </Button>
      </div>
    </div>
  );
}
