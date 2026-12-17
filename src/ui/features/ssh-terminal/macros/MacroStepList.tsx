import { id } from "./macro-id";
import { useTranslation } from "@/app-api";
import {
  ArrowDownRightIcon,
  ChevronDownIcon,
  ClockIcon,
  GitBranchIcon,
  PlusIcon,
  SyncIcon,
  TerminalIcon,
  TrashIcon,
} from "@/components/icons";
import { Button } from "@/components/button";
import { Input } from "@/components/input";
import { Textarea } from "@/components/textarea";
import { Checkbox } from "@/components/checkbox";
import { ToolbarBand } from "@/components/panel-layout";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { type MacroStep } from "./terminal-macros";

import { kit } from "@/components/kit-looks";
const STEP_TYPES = ["send", "wait", "delay", "if", "repeat"] as const;

const STEP_ICONS = {
  send: TerminalIcon,
  wait: ArrowDownRightIcon,
  delay: ClockIcon,
  if: GitBranchIcon,
  repeat: SyncIcon,
} as const;

function createStep(type: MacroStep["type"]): MacroStep {
  const stepId = id();
  switch (type) {
    case "send":
      return { id: stepId, type, text: "", pressEnter: true };
    case "delay":
      return { id: stepId, type, milliseconds: 1000 };
    case "wait":
      return {
        id: stepId,
        type,
        pattern: "",
        isRegex: false,
        timeoutMs: 10_000,
        onTimeout: "stop",
      };
    case "if":
      return {
        id: stepId,
        type,
        pattern: "",
        isRegex: false,
        then: [],
        else: [],
      };
    case "repeat":
      return { id: stepId, type, count: 2, steps: [] };
  }
}

function isValidRegex(pattern: string): boolean {
  try {
    new RegExp(pattern);
    return true;
  } catch {
    return false;
  }
}

/** Milliseconds are an implementation detail, so the editor works in seconds. */
function SecondsInput({
  valueMs,
  onChangeMs,
  minMs,
  label,
}: {
  valueMs: number;
  onChangeMs: (ms: number) => void;
  minMs: number;
  label: string;
}) {
  const { t } = useTranslation();
  return (
    <label className="flex items-center gap-2 text-small">
      <span className="text-fg-dim">{label}</span>
      <Input
        className="h-control w-short-field rounded-none text-small"
        type="number"
        min={minMs / 1000}
        max={300}
        step={0.5}
        value={valueMs / 1000}
        onChange={(event) => {
          const seconds = Number(event.target.value);
          onChangeMs(
            Number.isFinite(seconds)
              ? Math.max(minMs, Math.min(300_000, Math.round(seconds * 1000)))
              : minMs,
          );
        }}
      />
      <span className="text-fg-dim">{t("macros.seconds")}</span>
    </label>
  );
}

/** Shared text/regex matcher field used by both "wait" and "if". */
function MatchField({
  pattern,
  isRegex,
  label,
  placeholder,
  onChange,
}: {
  pattern: string;
  isRegex: boolean;
  label: string;
  placeholder: string;
  onChange: (next: { pattern?: string; isRegex?: boolean }) => void;
}) {
  const { t } = useTranslation();
  const badRegex = isRegex && pattern.length > 0 && !isValidRegex(pattern);

  return (
    <div className="space-y-1">
      <div className="text-small text-fg-dim">{label}</div>
      <Input
        className={`h-control rounded-none font-mono text-small ${
          badRegex ? kit.errorColor : ""
        }`}
        placeholder={placeholder}
        value={pattern}
        onChange={(event) => onChange({ pattern: event.target.value })}
      />
      {badRegex && (
        <div className="text-small text-error">
          {t("macros.match.invalidRegex")}
        </div>
      )}
      <label className="flex items-center gap-2 text-small text-fg-dim">
        <Checkbox
          checked={isRegex}
          onCheckedChange={(checked) => onChange({ isRegex: checked === true })}
        />
        {t("macros.match.useRegex")}
      </label>
    </div>
  );
}

function AddStepMenu({
  onAdd,
  compact,
}: {
  onAdd: (type: MacroStep["type"]) => void;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="sm"
          variant="outline"
          className={`rounded-none ${compact ? "h-control text-small" : "h-control w-full text-small"}`}
        >
          <PlusIcon className="mr-1 size-3" />
          {t("macros.addStep")}
          <ChevronDownIcon className="ml-1 size-3" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-side-list rounded-none">
        {STEP_TYPES.map((type) => {
          const Icon = STEP_ICONS[type];
          return (
            <DropdownMenuItem
              key={type}
              className="flex-col items-start gap-1 rounded-none"
              onSelect={() => onAdd(type)}
            >
              <span className="flex items-center gap-2 text-small font-strong">
                <Icon className="size-icon" />
                {t(`macros.stepTypes.${type}.label`)}
              </span>
              <span className="pl-4 text-small text-fg-dim">
                {t(`macros.stepTypes.${type}.help`)}
              </span>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function StepList({
  steps,
  onChange,
  depth = 0,
}: {
  steps: MacroStep[];
  onChange: (steps: MacroStep[]) => void;
  depth?: number;
}) {
  const { t } = useTranslation();

  const update = (index: number, step: MacroStep) => {
    const next = [...steps];
    next[index] = step;
    onChange(next);
  };

  return (
    <div className="flex flex-col gap-2">
      {steps.map((step, index) => {
        const Icon = STEP_ICONS[step.type];
        return (
          <div key={step.id} className={`${kit.hoverFill} ${kit.lineBox}`}>
            <ToolbarBand className={kit.lineColor}>
              <Icon className="size-icon shrink-0 text-fg-dim" />
              <span className="text-small font-strong">
                {t(`macros.stepTypes.${step.type}.label`)}
              </span>
              <Button
                size="icon"
                variant="ghost"
                className="ml-auto size-6 rounded-none"
                aria-label={t("macros.removeStep")}
                onClick={() => onChange(steps.filter((_, i) => i !== index))}
              >
                <TrashIcon className="size-3" />
              </Button>
            </ToolbarBand>

            <div className="space-y-2 p-2">
              {step.type === "send" && (
                <div className="space-y-2">
                  <Textarea
                    className="min-h-compact-list rounded-none font-mono text-small"
                    placeholder={t("macros.send.textPlaceholder")}
                    value={step.text}
                    onChange={(event) =>
                      update(index, { ...step, text: event.target.value })
                    }
                  />
                  <label className="flex items-center gap-2 text-small text-fg-dim">
                    <Checkbox
                      checked={step.pressEnter}
                      onCheckedChange={(checked) =>
                        update(index, { ...step, pressEnter: checked === true })
                      }
                    />
                    {t("macros.send.pressEnter")}
                  </label>
                </div>
              )}

              {step.type === "delay" && (
                <SecondsInput
                  label={t("macros.delay.duration")}
                  valueMs={step.milliseconds}
                  minMs={0}
                  onChangeMs={(milliseconds) =>
                    update(index, { ...step, milliseconds })
                  }
                />
              )}

              {step.type === "wait" && (
                <div className="space-y-2">
                  <MatchField
                    pattern={step.pattern}
                    isRegex={step.isRegex !== false}
                    label={t("macros.wait.pattern")}
                    placeholder={t("macros.wait.patternPlaceholder")}
                    onChange={(next) => update(index, { ...step, ...next })}
                  />
                  <SecondsInput
                    label={t("macros.wait.timeout")}
                    valueMs={step.timeoutMs}
                    minMs={100}
                    onChangeMs={(timeoutMs) =>
                      update(index, { ...step, timeoutMs })
                    }
                  />
                  <div className="space-y-1">
                    <div className="text-small text-fg-dim">
                      {t("macros.wait.onTimeout")}
                    </div>
                    <div className="flex gap-1">
                      {(["stop", "continue"] as const).map((mode) => (
                        <Button
                          key={mode}
                          size="sm"
                          variant={
                            step.onTimeout === mode ? "default" : "outline"
                          }
                          className="h-control flex-1 rounded-none text-small"
                          onClick={() =>
                            update(index, { ...step, onTimeout: mode })
                          }
                        >
                          {t(`macros.wait.${mode}`)}
                        </Button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {step.type === "if" && (
                <div className="space-y-3">
                  <MatchField
                    pattern={step.pattern}
                    isRegex={step.isRegex !== false}
                    label={t("macros.ifStep.pattern")}
                    placeholder={t("macros.ifStep.patternPlaceholder")}
                    onChange={(next) => update(index, { ...step, ...next })}
                  />
                  <div className={`pl-2 ${kit.lineLeft}`}>
                    <div className="mb-1 text-small font-strong text-ok">
                      {t("macros.ifStep.then")}
                    </div>
                    <StepList
                      steps={step.then}
                      depth={depth + 1}
                      onChange={(then) => update(index, { ...step, then })}
                    />
                  </div>
                  <div className={`pl-2 ${kit.lineLeft}`}>
                    <div className="mb-1 text-small font-strong text-warn">
                      {t("macros.ifStep.else")}
                    </div>
                    <StepList
                      steps={step.else}
                      depth={depth + 1}
                      onChange={(elseSteps) =>
                        update(index, { ...step, else: elseSteps })
                      }
                    />
                  </div>
                </div>
              )}

              {step.type === "repeat" && (
                <div className="space-y-2">
                  <label className="flex items-center gap-2 text-small">
                    <span className="text-fg-dim">
                      {t("macros.repeat.count")}
                    </span>
                    <Input
                      className="h-control w-short-field rounded-none text-small"
                      type="number"
                      min={1}
                      max={100}
                      value={step.count}
                      onChange={(event) =>
                        update(index, {
                          ...step,
                          count: Math.max(
                            1,
                            Math.min(100, Number(event.target.value) || 1),
                          ),
                        })
                      }
                    />
                    <span className="text-fg-dim">
                      {t("macros.repeat.times")}
                    </span>
                  </label>
                  <div className={`pl-2 ${kit.lineLeft}`}>
                    <StepList
                      steps={step.steps}
                      depth={depth + 1}
                      onChange={(nested) =>
                        update(index, { ...step, steps: nested })
                      }
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })}

      {depth < 4 && (
        <AddStepMenu
          compact={depth > 0}
          onAdd={(type) => onChange([...steps, createStep(type)])}
        />
      )}
    </div>
  );
}
