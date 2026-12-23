import "@/i18n/parts/terminal-look";
import { useState } from "react";
import { TrashIcon } from "@/components/icons";
import { Button } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
import { Input } from "@/components/input";
import { Label } from "@/components/label";
import { Select } from "@/components/select";
import { useTranslation } from "@/app-api";
import { kit } from "@/components/kit-looks";
import { loadLinearRegex, regexMatcher } from "../lib/linear-regex";
import {
  HIGHLIGHT_COLORS,
  MAX_HIGHLIGHT_PATTERN,
  MAX_HIGHLIGHT_RULES,
  type HighlightColor,
  type HighlightRule,
  type TerminalThemeColors,
} from "../../../../types/ssh-terminal/terminal-settings";

function newId(): string {
  return `hl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** A list of highlight rules and a form to add one. */
export function HighlightRules({
  rules,
  onChange,
  colors,
}: {
  rules: HighlightRule[];
  onChange: (rules: HighlightRule[]) => void;
  /** The theme the terminal uses, to show what each color looks like. */
  colors: Partial<TerminalThemeColors>;
}) {
  const { t } = useTranslation();
  const [pattern, setPattern] = useState("");
  const [color, setColor] = useState<HighlightColor>("yellow");
  const [regex, setRegex] = useState(false);
  const [matchCase, setMatchCase] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const colorName = (value: HighlightColor) =>
    t(`terminalLook.highlightColors.${value}`);

  const swatch = (value: HighlightColor) => (
    <span
      aria-hidden
      data-check-bg="skip"
      className={`size-icon shrink-0 rounded-control ${kit.lineBox}`}
      style={{ background: colors[value] }}
    />
  );

  async function add() {
    if (!pattern) return;
    if (rules.length >= MAX_HIGHLIGHT_RULES) {
      setError(
        t("terminalLook.highlightLimit", { count: MAX_HIGHLIGHT_RULES }),
      );
      return;
    }
    if (regex) {
      await loadLinearRegex().catch(() => {});
      if (!regexMatcher(pattern, matchCase)) {
        setError(t("terminalLook.highlightBadRegex"));
        return;
      }
    }
    setError(null);
    onChange([...rules, { id: newId(), pattern, regex, matchCase, color }]);
    setPattern("");
  }

  return (
    <div className="flex flex-col gap-2">
      {rules.length > 0 && (
        <ul
          className={`flex flex-col overflow-hidden rounded-card ${kit.lineBox}`}
        >
          {rules.map((rule) => (
            <li
              key={rule.id}
              className={`flex items-center gap-2 px-2 py-1 last:border-0 ${kit.lineBottom}`}
            >
              {swatch(rule.color)}
              <span className="min-w-0 flex-1 truncate font-mono text-small">
                {rule.pattern}
              </span>
              <span className="truncate text-small text-fg-dim">
                {[
                  colorName(rule.color),
                  rule.regex && t("terminalLook.highlightRegex"),
                  rule.matchCase && t("terminalLook.highlightMatchCase"),
                ]
                  .filter(Boolean)
                  .join(" | ")}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={t("terminalLook.highlightRemove", {
                  pattern: rule.pattern,
                })}
                onClick={() =>
                  onChange(rules.filter((item) => item.id !== rule.id))
                }
              >
                <TrashIcon />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={pattern}
          maxLength={MAX_HIGHLIGHT_PATTERN}
          spellCheck={false}
          className="h-control min-w-0 flex-1 basis-form-label font-mono text-small"
          aria-label={t("terminalLook.highlightPattern")}
          placeholder={t("terminalLook.highlightPattern")}
          onChange={(e) => setPattern(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            void add();
          }}
        />
        <div className="flex items-center gap-1">
          {swatch(color)}
          <Select
            value={color}
            onValueChange={(value) => setColor(value as HighlightColor)}
            aria-label={t("terminalLook.highlightColor")}
            options={HIGHLIGHT_COLORS.map((value) => ({
              value,
              label: colorName(value),
            }))}
          />
        </div>
        <Label className="flex items-center gap-1 text-small font-normal">
          <Checkbox
            checked={regex}
            onCheckedChange={(next) => setRegex(next === true)}
          />
          {t("terminalLook.highlightRegex")}
        </Label>
        <Label className="flex items-center gap-1 text-small font-normal">
          <Checkbox
            checked={matchCase}
            onCheckedChange={(next) => setMatchCase(next === true)}
          />
          {t("terminalLook.highlightMatchCase")}
        </Label>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-control text-small"
          disabled={!pattern}
          onClick={() => void add()}
        >
          {t("terminalLook.highlightAdd")}
        </Button>
      </div>
      {error && <p className="text-small text-error">{error}</p>}
    </div>
  );
}
