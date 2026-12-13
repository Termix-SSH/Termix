import * as React from "react";
import { useTranslation } from "react-i18next";
import { DownloadIcon, UploadIcon } from "@/components/icons";
import { Button } from "@/components/button";
import { Input } from "@/components/input";
import {
  ErrorLine,
  FormActions,
  FormRow,
  SectionHeading,
} from "@/components/form-row";
import { Pane } from "@/components/pane";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/select";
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

function TokenField({
  def,
  fallback,
  value,
  onChange,
}: {
  def: TokenDef;
  fallback: TokenValue;
  value: TokenValue | undefined;
  onChange: (value: TokenValue | undefined) => void;
}) {
  const { t } = useTranslation();
  const shown = value ?? fallback;
  const [draft, setDraft] = React.useState(String(shown));
  React.useEffect(() => setDraft(String(shown)), [shown]);
  const commit = (text: string) => {
    if (text.trim() === "") return onChange(undefined);
    const raw =
      def.kind === "length" || def.kind === "number" ? Number(text) : text;
    const clean = cleanTokenValue(def, raw);
    if (clean === null) {
      setDraft(String(shown));
      return;
    }
    onChange(clean === fallback ? undefined : clean);
  };
  const id = `token-${def.name}`;
  return (
    <FormRow
      label={def.name}
      htmlFor={id}
      hint={
        def.kind === "length" || def.kind === "number"
          ? t("themeEditor.range", {
              use: t(`themeEditor.tokens.${def.name}`),
              min: def.min,
              max: def.max,
            })
          : t(`themeEditor.tokens.${def.name}`)
      }
    >
      <div className="flex items-center gap-2">
        {def.kind === "color" && (
          <input
            type="color"
            aria-label={def.name}
            value={String(shown).slice(0, 7)}
            onChange={(event) => commit(event.target.value)}
            className="h-control w-control shrink-0 cursor-pointer rounded-control line-box bg-content p-0"
          />
        )}
        <Input
          id={id}
          value={draft}
          type={
            def.kind === "length" || def.kind === "number" ? "number" : "text"
          }
          min={def.min}
          max={def.max}
          step={def.kind === "number" && Number(def.max) < 10 ? 0.05 : 1}
          className={def.kind === "color" ? "font-mono" : undefined}
          onChange={(event) => {
            setDraft(event.target.value);
            if (def.kind !== "font" && def.kind !== "shadow")
              commit(event.target.value);
          }}
          onBlur={(event) => commit(event.target.value)}
        />
        {value !== undefined && (
          <Button variant="ghost" onClick={() => onChange(undefined)}>
            {t("themeEditor.reset")}
          </Button>
        )}
      </div>
    </FormRow>
  );
}

/**
 * Changes any token, warns when text gets hard to read, and imports and
 * exports theme files. With `live` on, every change shows on the whole app
 * at once until the editor closes.
 */
export function ThemeEditor({
  value,
  onChange,
  density = "normal",
  onDensityChange,
  live = true,
  onSave,
  className,
}: {
  value: ThemeFile;
  onChange: (next: ThemeFile) => void;
  density?: Density;
  onDensityChange?: (density: Density) => void;
  live?: boolean;
  onSave?: (theme: ThemeFile) => void;
  className?: string;
}) {
  const { t } = useTranslation();
  const { setLookPreview } = useTheme();
  const [importError, setImportError] = React.useState<string | null>(null);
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

  return (
    <div data-slot="theme-editor" className={cn("flex flex-col", className)}>
      <Pane className="flex flex-col gap-3 p-4">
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
          <Select
            value={value.base}
            onValueChange={(base) =>
              onChange({ ...value, base: base as ThemeBase })
            }
          >
            <SelectTrigger
              aria-label={t("themeEditor.base")}
              className="w-full"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="dark">{t("looks.theme.dark")}</SelectItem>
              <SelectItem value="light">{t("looks.theme.light")}</SelectItem>
            </SelectContent>
          </Select>
        </FormRow>
        {onDensityChange && (
          <FormRow label={t("themeEditor.density")}>
            <Select
              value={density}
              onValueChange={(next) => onDensityChange(next as Density)}
            >
              <SelectTrigger
                aria-label={t("themeEditor.density")}
                className="w-full"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DENSITIES.map((entry) => (
                  <SelectItem key={entry} value={entry}>
                    {t(`themeEditor.densities.${entry}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormRow>
        )}
        <FormActions>
          <Button onClick={() => fileRef.current?.click()}>
            <UploadIcon />
            {t("themeEditor.import")}
          </Button>
          <Button onClick={exportFile}>
            <DownloadIcon />
            {t("themeEditor.export")}
          </Button>
          <Button
            variant="ghost"
            onClick={() => onChange({ ...value, tokens: {} })}
          >
            {t("themeEditor.resetAll")}
          </Button>
          {onSave && (
            <Button
              variant="primary"
              className="ml-auto"
              onClick={() => onSave(value)}
            >
              {t("common.save")}
            </Button>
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
        </FormActions>
        {importError && <ErrorLine>{importError}</ErrorLine>}
        {warnings.map((warning) => (
          <ErrorLine key={`${warning.fg}-${warning.bg}`}>
            {t("themeEditor.lowContrast", {
              fg: warning.fg,
              bg: warning.bg,
              ratio: warning.ratio.toFixed(2),
            })}
          </ErrorLine>
        ))}
      </Pane>
      {TOKEN_GROUPS.map((group) => (
        <Pane key={group} edge="top" className="flex flex-col gap-3 p-4">
          <SectionHeading title={t(`themeEditor.groups.${group}`)} />
          {TOKENS.filter((def) => def.group === group).map((def) => (
            <TokenField
              key={def.name}
              def={def}
              fallback={defaults[def.name]}
              value={value.tokens[def.name]}
              onChange={(next) => setToken(def.name, next)}
            />
          ))}
        </Pane>
      ))}
    </div>
  );
}
