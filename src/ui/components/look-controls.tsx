import * as React from "react";
import { useTranslation } from "react-i18next";
import { CheckIcon, PaintbrushIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { Select } from "@/components/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/tooltip";
import { cn } from "@/lib/utils";
import { ACCENT_SWATCHES, cleanAccent, readableOn } from "@/theme/accent";
import { cleanColor } from "@/theme/theme-file";
import {
  CUSTOM_PREFIX,
  MAX_FONT_NAME,
  UI_FONT_PRESETS,
  cleanUiFont,
} from "@/theme/ui-font";

/** A theme's colors in a small rounded box, for theme lists. */
export function ThemeSwatch({
  swatch,
  className,
}: {
  swatch: { background: string; panel: string; text: string; accent: string };
  className?: string;
}) {
  return (
    <span
      aria-hidden
      data-slot="theme-swatch"
      data-check-bg="skip"
      className={cn(
        "flex size-icon shrink-0 overflow-hidden rounded-control line-box",
        className,
      )}
    >
      <span className="flex-1" style={{ backgroundColor: swatch.panel }} />
      <span
        className="flex flex-1 flex-col items-center justify-center gap-1"
        style={{ backgroundColor: swatch.background }}
      >
        <span
          className="size-1 rounded-pill"
          style={{ backgroundColor: swatch.accent }}
        />
        <span
          className="size-1 rounded-pill"
          style={{ backgroundColor: swatch.text }}
        />
      </span>
    </span>
  );
}

const swatchClass =
  "relative flex size-control shrink-0 items-center justify-center rounded-pill line-box pointer-coarse:size-touch [&_svg]:size-icon";

function Swatch({
  color,
  label,
  selected,
  onSelect,
}: {
  color: string;
  label: string;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          role="radio"
          aria-checked={selected}
          aria-label={label}
          data-accent={color}
          className={swatchClass}
          style={{ backgroundColor: color, color: readableOn(color) }}
          onClick={onSelect}
        >
          {selected && <CheckIcon />}
        </button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/**
 * The accent color over any theme: the theme's own, a few swatches, or any
 * color. Null means the theme's own.
 */
export function AccentPicker({
  value,
  onChange,
  themeAccent,
  className,
}: {
  value: string | null;
  onChange: (next: string | null) => void;
  /** The theme's own accent, drawn on the default swatch. */
  themeAccent: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const current = cleanAccent(value);
  const custom =
    current && !ACCENT_SWATCHES.includes(current as never) ? current : null;
  const customLabel = t("accent.custom");
  const pickerRef = React.useRef<HTMLInputElement>(null);
  return (
    <div
      role="radiogroup"
      aria-label={t("accent.label")}
      data-slot="accent-picker"
      data-check-bg="skip"
      className={cn("flex flex-wrap items-center gap-2", className)}
    >
      <Swatch
        color={themeAccent}
        label={t("accent.themeDefault")}
        selected={!current}
        onSelect={() => onChange(null)}
      />
      {ACCENT_SWATCHES.map((color) => (
        <Swatch
          key={color}
          color={color}
          label={t("accent.swatch", { color })}
          selected={current === color}
          onSelect={() => onChange(color)}
        />
      ))}
      <span className="relative flex">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              role="radio"
              aria-checked={!!custom}
              aria-label={customLabel}
              className={cn(swatchClass, !custom && "bg-field text-fg-dim")}
              style={
                custom
                  ? { backgroundColor: custom, color: readableOn(custom) }
                  : undefined
              }
              onClick={() => pickerRef.current?.click()}
            >
              {custom ? <CheckIcon /> : <PaintbrushIcon />}
            </button>
          </TooltipTrigger>
          <TooltipContent>{customLabel}</TooltipContent>
        </Tooltip>
        <input
          ref={pickerRef}
          type="color"
          tabIndex={-1}
          aria-hidden
          value={current ?? themeAccent}
          onChange={(event) => onChange(cleanAccent(event.target.value))}
          className="sr-only bottom-0 inset-s-0"
        />
      </span>
    </div>
  );
}

/**
 * A color with its picker and its hex text. Text is checked as it is typed
 * and only a clean color is passed on.
 */
export function ColorField({
  id,
  value,
  onChange,
  label,
  invalid,
}: {
  id?: string;
  value: string;
  onChange: (next: string) => void;
  label: string;
  invalid?: boolean;
}) {
  const [draft, setDraft] = React.useState(value);
  React.useEffect(() => setDraft(value), [value]);
  const commit = (text: string) => {
    const clean = cleanColor(text);
    if (clean) onChange(clean);
    else setDraft(value);
  };
  return (
    <div
      data-slot="color-field"
      className="flex min-w-0 flex-1 items-center gap-2"
    >
      <span
        data-check-bg="skip"
        className="relative flex size-control shrink-0 overflow-hidden rounded-control line-box pointer-coarse:size-touch"
      >
        <span className="flex-1" style={{ backgroundColor: value }} />
        <input
          type="color"
          tabIndex={-1}
          aria-label={label}
          value={value.slice(0, 7)}
          onChange={(event) => onChange(event.target.value)}
          className="absolute inset-0 size-full cursor-pointer opacity-0"
        />
      </span>
      <Input
        id={id}
        value={draft}
        aria-label={id ? undefined : label}
        aria-invalid={invalid || undefined}
        className="font-mono"
        spellCheck={false}
        onChange={(event) => {
          setDraft(event.target.value);
          const clean = cleanColor(event.target.value);
          if (clean) onChange(clean);
        }}
        onBlur={(event) => commit(event.target.value)}
      />
    </div>
  );
}

const SYSTEM_FONT = "system";

/**
 * The interface font over any theme: the theme's own, a few common stacks,
 * or any installed font by name. Null means the theme's own.
 */
export function UiFontPicker({
  value,
  onChange,
  className,
}: {
  value: string | null;
  onChange: (next: string | null) => void;
  className?: string;
}) {
  const { t } = useTranslation();
  const current = cleanUiFont(value);
  const isCustom = current?.startsWith(CUSTOM_PREFIX) ?? false;
  const [custom, setCustom] = React.useState(
    isCustom ? current!.slice(CUSTOM_PREFIX.length) : "",
  );
  const [customOn, setCustomOn] = React.useState(isCustom);
  // A font that arrives later, from the account, fills the box too.
  React.useEffect(() => {
    if (!isCustom) return;
    setCustom((typed) =>
      cleanUiFont(CUSTOM_PREFIX + typed) === current
        ? typed
        : current!.slice(CUSTOM_PREFIX.length),
    );
  }, [current, isCustom]);
  const showCustom = customOn || isCustom;
  const selected = showCustom ? CUSTOM_PREFIX : (current ?? SYSTEM_FONT);
  const options = [
    { value: SYSTEM_FONT, label: t("uiFont.themeDefault") },
    ...UI_FONT_PRESETS.map((preset) => ({
      value: preset.id,
      label: preset.id === "monospace" ? t("uiFont.monospace") : preset.label,
    })),
    { value: CUSTOM_PREFIX, label: t("uiFont.custom") },
  ];
  return (
    <div
      data-slot="ui-font-picker"
      className={cn("flex flex-wrap items-center gap-2", className)}
    >
      <Select
        value={selected}
        aria-label={t("uiFont.label")}
        options={options}
        className="w-auto min-w-0 flex-1"
        onValueChange={(next) => {
          if (next === CUSTOM_PREFIX) {
            setCustomOn(true);
            onChange(cleanUiFont(CUSTOM_PREFIX + custom));
            return;
          }
          setCustomOn(false);
          onChange(next === SYSTEM_FONT ? null : cleanUiFont(next));
        }}
      />
      {showCustom && (
        <Input
          value={custom}
          maxLength={MAX_FONT_NAME}
          aria-label={t("uiFont.customName")}
          placeholder={t("uiFont.customPlaceholder")}
          className="w-auto min-w-0 flex-1"
          onChange={(event) => {
            setCustom(event.target.value);
            onChange(cleanUiFont(CUSTOM_PREFIX + event.target.value));
          }}
        />
      )}
    </div>
  );
}
