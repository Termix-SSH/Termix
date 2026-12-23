import "@/i18n/parts/theme-editor";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { DownloadIcon, UndoIcon, UploadIcon } from "@/components/icons";
import { Badge } from "@/components/badge";
import { Button, ButtonGroup, IconButton } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
import { EmptyState } from "@/components/empty-state";
import { ErrorLine, FormActions, FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { List, ListRow } from "@/components/list";
import { ColorField } from "@/components/look-controls";
import { Meter } from "@/components/meter";
import { SearchBox } from "@/components/search-box";
import { SectionCard, SectionColumns } from "@/components/section-card";
import { Select } from "@/components/select";
import { Slider } from "@/components/slider";
import { Switch } from "@/components/switch";
import { useTheme } from "@/components/theme-provider";
import { cn } from "@/lib/utils";
import { lowContrastPairs } from "@/theme/contrast";
import {
  cleanTokenValue,
  parseThemeFile,
  resolveTokens,
  serializeThemeFile,
  THEME_FORMAT,
  type ThemeBase,
  type ThemeFile,
} from "@/theme/theme-file";
import {
  DENSITIES,
  TOKEN_GROUPS,
  TOKENS,
  type Density,
  type TokenDef,
  type TokenValue,
} from "@/theme/tokens";

export const EMPTY_THEME: ThemeFile = {
  format: THEME_FORMAT,
  name: "",
  base: "dark",
  tokens: {},
};

type Warning = { fg: string; bg: string; ratio: number };

/** The control for one token, by its kind. */
function TokenControl({
  def,
  shown,
  onChange,
  invalid,
}: {
  def: TokenDef;
  shown: TokenValue;
  onChange: (value: TokenValue) => void;
  invalid: boolean;
}) {
  const id = `token-${def.name}`;
  const [draft, setDraft] = React.useState(String(shown));
  React.useEffect(() => setDraft(String(shown)), [shown]);
  const commit = (text: string) => {
    const raw =
      def.kind === "length" || def.kind === "number" ? Number(text) : text;
    const clean = text.trim() === "" ? null : cleanTokenValue(def, raw);
    if (clean === null) setDraft(String(shown));
    else onChange(clean);
  };

  if (def.kind === "color") {
    return (
      <ColorField
        id={id}
        label={def.name}
        value={String(shown)}
        invalid={invalid}
        onChange={(next) => {
          const clean = cleanTokenValue(def, next);
          if (clean !== null) onChange(clean);
        }}
      />
    );
  }
  if (def.kind === "length" || def.kind === "number") {
    const step = def.kind === "number" && Number(def.max) < 10 ? 0.05 : 1;
    return (
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <Slider
          aria-label={def.name}
          min={def.min}
          max={def.max === 999 ? 48 : def.max}
          step={step}
          value={[Math.min(Number(shown), def.max === 999 ? 48 : 9999)]}
          onValueChange={([next]) => onChange(next)}
        />
        <Input
          id={id}
          type="number"
          value={draft}
          min={def.min}
          max={def.max}
          step={step}
          className="w-short-field shrink-0"
          onChange={(event) => setDraft(event.target.value)}
          onBlur={(event) => commit(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") commit(event.currentTarget.value);
          }}
        />
      </div>
    );
  }
  return (
    <Input
      id={id}
      value={draft}
      spellCheck={false}
      className={def.kind === "shadow" ? "font-mono" : undefined}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={(event) => commit(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit(event.currentTarget.value);
      }}
    />
  );
}

function TokenRow({
  def,
  fallback,
  value,
  warnings,
  onChange,
}: {
  def: TokenDef;
  fallback: TokenValue;
  value: TokenValue | undefined;
  warnings: Warning[];
  onChange: (value: TokenValue | undefined) => void;
}) {
  const { t } = useTranslation();
  const use = t(`themeEditor.tokens.${def.name}`);
  const hint =
    def.kind === "length" || def.kind === "number"
      ? t("themeEditor.range", { use, min: def.min, max: def.max })
      : use;
  const error = warnings.length
    ? warnings
        .map((w) =>
          t("themeEditor.lowContrast", {
            fg: w.fg,
            bg: w.bg,
            ratio: w.ratio.toFixed(2),
          }),
        )
        .join(". ")
    : undefined;
  return (
    <FormRow
      label={<span className="font-mono">{def.name}</span>}
      htmlFor={`token-${def.name}`}
      hint={hint}
      error={error}
    >
      <div data-token={def.name} className="flex min-w-0 items-center gap-2">
        <TokenControl
          def={def}
          shown={value ?? fallback}
          invalid={warnings.length > 0}
          onChange={(next) => onChange(next === fallback ? undefined : next)}
        />
        <IconButton
          data-slot="token-reset"
          label={t("themeEditor.resetToken", { name: def.name })}
          disabled={value === undefined}
          onClick={() => onChange(undefined)}
        >
          <UndoIcon />
        </IconButton>
      </div>
    </FormRow>
  );
}

/** A few parts drawn in the theme being edited. */
export function ThemePreview() {
  const { t } = useTranslation();
  return (
    <SectionCard title={t("themeEditor.preview")}>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary">{t("themeEditor.sample.main")}</Button>
        <Button>{t("themeEditor.sample.normal")}</Button>
        <Button variant="danger">{t("themeEditor.sample.danger")}</Button>
      </div>
      <Input
        aria-label={t("themeEditor.sample.field")}
        placeholder={t("themeEditor.sample.field")}
      />
      <div className="flex items-center gap-3">
        <Switch defaultChecked aria-label={t("themeEditor.sample.on")} />
        <Checkbox defaultChecked aria-label={t("themeEditor.sample.on")} />
        <Button variant="link">{t("themeEditor.sample.link")}</Button>
      </div>
      <List label={t("themeEditor.preview")}>
        <ListRow title={t("themeEditor.sample.row")} detail="10.0.0.2" />
        <ListRow
          title={t("themeEditor.sample.selected")}
          detail="10.0.0.3"
          selected
        />
      </List>
      <div className="flex flex-wrap gap-2">
        <Badge variant="ok">{t("themeEditor.sample.ok")}</Badge>
        <Badge variant="warn">{t("themeEditor.sample.warn")}</Badge>
        <Badge variant="error">{t("themeEditor.sample.error")}</Badge>
      </div>
      <Meter percent={62} label={t("themeEditor.sample.meter")} />
      <p className="text-small text-fg-dim">{t("themeEditor.sample.dim")}</p>
    </SectionCard>
  );
}

function matches(def: TokenDef, needle: string, use: string, group: string) {
  if (!needle) return true;
  return [def.name, use, group].some((text) =>
    text.toLowerCase().includes(needle),
  );
}

/**
 * Changes any token, grouped by area with a search, warns when text gets
 * hard to read, and imports and exports theme files. With `live` on, every
 * change shows on the whole app at once until the editor closes.
 */
export function ThemeEditor({
  value,
  onChange,
  density = "normal",
  onDensityChange,
  live = true,
  className,
}: {
  value: ThemeFile;
  onChange: (next: ThemeFile) => void;
  density?: Density;
  onDensityChange?: (density: Density) => void;
  live?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const { setLookPreview } = useTheme();
  const [importError, setImportError] = React.useState<string | null>(null);
  const [query, setQuery] = React.useState("");
  const fileRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (!live) return;
    setLookPreview({
      theme: { base: value.base, tokens: value.tokens },
      density,
    });
  }, [live, value, density, setLookPreview]);
  React.useEffect(() => {
    if (!live) return;
    return () => setLookPreview(null);
  }, [live, setLookPreview]);

  const resolved = React.useMemo(
    () => resolveTokens(value.base, density, value.tokens),
    [value, density],
  );
  const defaults = React.useMemo(
    () => resolveTokens(value.base, density),
    [value.base, density],
  );
  const warnings = lowContrastPairs(resolved);
  const needle = query.trim().toLowerCase();

  const setToken = (name: string, next: TokenValue | undefined) => {
    const tokens = { ...value.tokens };
    if (next === undefined) delete tokens[name];
    else tokens[name] = next;
    onChange({ ...value, tokens });
  };

  const importText = (text: string) => {
    const parsed = parseThemeFile(text);
    if (parsed.ok === false) {
      setImportError(t(`themeEditor.importError.${parsed.error}`));
      return;
    }
    setImportError(
      parsed.dropped.length
        ? t("themeEditor.importDropped", { names: parsed.dropped.join(", ") })
        : null,
    );
    onChange(parsed.theme);
  };

  const exportFile = () => {
    const blob = new Blob([serializeThemeFile(value)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${(value.name || "theme").replace(/[^\w-]+/g, "-")}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const groups = TOKEN_GROUPS.map((group) => {
    const label = t(`themeEditor.groups.${group}`);
    const defs = TOKENS.filter(
      (def) =>
        def.group === group &&
        matches(def, needle, t(`themeEditor.tokens.${def.name}`), label),
    );
    return { group, label, defs };
  }).filter((entry) => entry.defs.length > 0);
  const changed = Object.keys(value.tokens).length;

  return (
    <div
      data-slot="theme-editor"
      className={cn("flex flex-col gap-3", className)}
    >
      <SectionColumns side={<ThemePreview />}>
        <SectionCard
          title={t("themeEditor.theme")}
          actions={
            <>
              <IconButton
                label={t("themeEditor.import")}
                onClick={() => fileRef.current?.click()}
              >
                <UploadIcon />
              </IconButton>
              <IconButton label={t("themeEditor.export")} onClick={exportFile}>
                <DownloadIcon />
              </IconButton>
            </>
          }
        >
          <FormRow label={t("themeEditor.name")} htmlFor="theme-name">
            <Input
              id="theme-name"
              value={value.name}
              maxLength={60}
              onChange={(event) =>
                onChange({ ...value, name: event.target.value })
              }
            />
          </FormRow>
          <FormRow label={t("themeEditor.base")}>
            <ButtonGroup
              label={t("themeEditor.base")}
              value={value.base}
              onChange={(base: ThemeBase) => onChange({ ...value, base })}
              items={[
                { value: "dark", label: t("looks.theme.dark") },
                { value: "light", label: t("looks.theme.light") },
              ]}
            />
          </FormRow>
          {onDensityChange && (
            <FormRow label={t("themeEditor.density")}>
              <Select
                value={density}
                onValueChange={(next) => onDensityChange(next as Density)}
                aria-label={t("themeEditor.density")}
                options={DENSITIES.map((entry) => ({
                  value: entry,
                  label: t(`themeEditor.densities.${entry}`),
                }))}
              />
            </FormRow>
          )}
          <FormRow label={t("themeEditor.changed")}>
            <div className="flex min-h-control items-center gap-2">
              <span className="text-normal text-fg">
                {t("themeEditor.changedCount", { count: changed })}
              </span>
              <Button
                variant="ghost"
                disabled={changed === 0}
                onClick={() => onChange({ ...value, tokens: {} })}
              >
                {t("themeEditor.resetAll")}
              </Button>
            </div>
          </FormRow>
          <FormActions>
            <SearchBox
              value={query}
              onChange={setQuery}
              placeholder={t("themeEditor.search")}
            />
          </FormActions>
          {importError && <ErrorLine>{importError}</ErrorLine>}
          {warnings.length > 0 && (
            <ErrorLine>
              {t("themeEditor.lowContrastCount", { count: warnings.length })}
            </ErrorLine>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={async (event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) importText(await file.text());
            }}
          />
        </SectionCard>
        {groups.length === 0 && <EmptyState title={t("themeEditor.noMatch")} />}
        {groups.map(({ group, label, defs }) => (
          <SectionCard key={group} title={label}>
            {defs.map((def) => (
              <TokenRow
                key={def.name}
                def={def}
                fallback={defaults[def.name]}
                value={value.tokens[def.name]}
                warnings={
                  def.kind === "color"
                    ? warnings.filter(
                        (w) => w.fg === def.name || w.bg === def.name,
                      )
                    : []
                }
                onChange={(next) => setToken(def.name, next)}
              />
            ))}
          </SectionCard>
        ))}
      </SectionColumns>
    </div>
  );
}
