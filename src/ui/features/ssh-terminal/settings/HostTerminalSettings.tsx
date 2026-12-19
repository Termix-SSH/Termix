import { TerminalBehaviorSettings } from "./TerminalBehaviorSettings";
import { useMemo, useState, useEffect } from "react";
import { setThemePreview } from "../look/theme-preview";
import { InfoIcon, PaintbrushIcon, XIcon } from "@/components/icons";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { FakeSwitch, SectionCard, SettingRow } from "@/components/section-card";
import { HostDefaultBadge } from "@/lib/host-defaults-context";
import { Input } from "@/components/input";
import { Select2 } from "@/components/select2";
import { Slider } from "@/components/slider";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/tooltip";
import { useConfirm } from "@/components/surface/surface-scope";
import {
  useSettings,
  useTranslation,
  type HostEditorSectionProps,
} from "@/app-api";
import { TerminalPreview } from "../look/TerminalPreview";
import {
  TERMINAL_THEMES,
  TERMINAL_FONTS,
  BELL_STYLES,
  CURSOR_STYLES,
} from "../look/terminal-themes";
import {
  TERMINAL_FONT_ZOOM_MIN,
  TERMINAL_FONT_ZOOM_MAX,
} from "../look/terminal-font-zoom";
import {
  readHostTerminalSettings,
  readUserSettings,
  type BackspaceMode,
  type BellStyle,
  type CursorStyle,
  type HostTerminalSettings as HostTerminalValues,
  type SavedCustomTheme,
} from "../../../../types/ssh-terminal/terminal-settings";
import { invalidateTerminalClientSettings } from "../terminal-settings";
import { MAX_TERMINAL_PADDING } from "../terminal/terminal-padding";

import { kit } from "@/components/kit-looks";
const PLUGIN_ID = "ssh-terminal";
const CUSTOM_FONT_OPTION = "__custom__";

type HostPluginSettings = Record<string, Record<string, unknown>>;

/**
 * The host editor's terminal appearance and behavior cards. The values are
 * this plugin's host settings, kept on the editor form under pluginSettings
 * and saved with the host.
 */
export function HostTerminalSettings({
  form: editorForm,
  updateForm,
  advanced = true,
}: Pick<HostEditorSectionProps, "form" | "setField" | "updateForm" | "host"> & {
  /** False in the simple host editor: theme, font and size only. */
  advanced?: boolean;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [themeName, setThemeName] = useState("");
  const userSettings = useSettings("user");
  // The preview ends when the editor section goes away.
  useEffect(() => () => setThemePreview(null), []);

  const stored = ((editorForm?.pluginSettings as HostPluginSettings)?.[
    PLUGIN_ID
  ] ?? {}) as Record<string, unknown>;
  // The form holds what the host follows, so this is what it will look like.
  const form = readHostTerminalSettings(stored) as HostTerminalValues;

  const writeValues = (values: Record<string, unknown>) =>
    updateForm((current) => {
      const all = (current.pluginSettings ?? {}) as HostPluginSettings;
      return {
        ...current,
        pluginSettings: {
          ...all,
          [PLUGIN_ID]: { ...(all[PLUGIN_ID] ?? {}), ...values },
        },
      };
    });

  const setField = <K extends keyof HostTerminalValues>(
    key: K,
    value: HostTerminalValues[K],
  ) => writeValues({ [key]: value });

  const [isCustomFont, setIsCustomFont] = useState(
    () => !TERMINAL_FONTS.some((f) => f.value === form.fontFamily),
  );
  const savedThemes: SavedCustomTheme[] = useMemo(
    () => readUserSettings(userSettings.values).customThemes,
    [userSettings.values],
  );
  const [savingTheme, setSavingTheme] = useState(false);

  const saveThemes = async (updated: SavedCustomTheme[]) => {
    await userSettings.save({ customThemes: updated });
    invalidateTerminalClientSettings();
  };

  const handleSaveAsGlobalTheme = async () => {
    const colors = form.customThemeColors;
    if (!colors) return;
    const name = themeName;
    if (!name.trim()) return;
    setSavingTheme(true);
    try {
      await saveThemes([
        ...savedThemes,
        {
          id:
            "theme-" +
            Date.now() +
            "-" +
            Math.random().toString(36).slice(2, 8),
          name: name.trim(),
          colors,
        },
      ]);
      toast.success(t("hosts.saveGlobalThemeSuccess"));
      setThemeName("");
    } catch {
      toast.error(t("hosts.saveGlobalThemeError"));
    } finally {
      setSavingTheme(false);
    }
  };

  const handleDeleteGlobalTheme = async (id: string) => {
    const theme = savedThemes.find((entry) => entry.id === id);
    const ok = await confirm({
      title: t("hosts.deleteGlobalThemeConfirm", { name: theme?.name ?? "" }),
    });
    if (!ok) return;
    try {
      await saveThemes(savedThemes.filter((theme) => theme.id !== id));
    } catch {
      toast.error(t("hosts.saveGlobalThemeError"));
    }
  };

  const handleApplyGlobalTheme = (id: string) => {
    const theme = savedThemes.find((entry) => entry.id === id);
    if (!theme) return;
    setField("customThemeColors", { ...theme.colors });
  };

  return (
    <>
      <SectionCard
        title={t("hosts.terminalAppearance")}
        icon={<PaintbrushIcon className="size-icon" />}
      >
        <div className="flex flex-col gap-4 py-3">
          <>
            <div className="space-y-2">
              <label className="text-small font-strong text-fg-dim">
                {t("hosts.themePreview")}
              </label>
              <TerminalPreview
                theme={form.theme}
                fontSize={form.fontSize}
                fontFamily={form.fontFamily}
                cursorStyle={form.cursorStyle}
                cursorBlink={form.cursorBlink}
                letterSpacing={form.letterSpacing}
                lineHeight={form.lineHeight}
                customThemeColors={form.customThemeColors ?? undefined}
              />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="flex flex-col gap-1">
                <label className="flex items-center gap-1 text-small font-strong text-fg-dim">
                  {t("hosts.colorTheme")}
                  <HostDefaultBadge settingKey="theme" />
                </label>
                <Select2
                  value={form.theme}
                  onChange={(e) => {
                    const newTheme = e.target.value;
                    setField("theme", newTheme);
                    setThemePreview(newTheme);
                    if (newTheme === "custom" && !form.customThemeColors) {
                      setField("customThemeColors", {
                        ...TERMINAL_THEMES.termixDark.colors,
                      });
                    }
                  }}
                  className={`flex h-control w-full px-3 py-1 text-small outline-none ${kit.content} ${kit.lineBox} ${kit.focusRing}`}
                >
                  {Object.entries(TERMINAL_THEMES)
                    .filter(
                      ([key]) => key !== "termixDark" && key !== "termixLight",
                    )
                    .map(([key, theme]) => (
                      <option key={key} value={key}>
                        {theme.name}
                      </option>
                    ))}
                </Select2>
              </div>
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-1">
                  <label className="flex items-center gap-1 text-small font-strong text-fg-dim">
                    {t("hosts.fontFamilyLabel")}
                    <HostDefaultBadge settingKey="fontFamily" />
                  </label>
                  <TooltipProvider delayDuration={200}>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <InfoIcon className="size-3 text-fg-dim" />
                      </TooltipTrigger>
                      <TooltipContent side="top">
                        {t("hosts.fontFamilyCustomHint")}
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                </div>
                <Select2
                  value={isCustomFont ? CUSTOM_FONT_OPTION : form.fontFamily}
                  onChange={(e) => {
                    if (e.target.value === CUSTOM_FONT_OPTION) {
                      setIsCustomFont(true);
                      setField("fontFamily", "");
                    } else {
                      setIsCustomFont(false);
                      setField("fontFamily", e.target.value);
                    }
                  }}
                  className={`flex h-control w-full px-3 py-1 text-small outline-none font-mono ${kit.content} ${kit.lineBox} ${kit.focusRing}`}
                >
                  {TERMINAL_FONTS.map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                  <option value={CUSTOM_FONT_OPTION}>
                    {t("hosts.fontFamilyCustomOption")}
                  </option>
                </Select2>
                {isCustomFont && (
                  <Input
                    value={form.fontFamily}
                    onChange={(e) => setField("fontFamily", e.target.value)}
                    placeholder={t("hosts.fontFamilyCustomPlaceholder")}
                    className="h-control text-small font-mono"
                  />
                )}
              </div>
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-1 text-small font-strong text-fg-dim">
                    {t("hosts.fontSizeLabel")}
                    <HostDefaultBadge settingKey="fontSize" />
                  </label>
                  <span className="text-small text-fg-dim tabular-nums">
                    {form.fontSize}px
                  </span>
                </div>
                <Slider
                  aria-label={t("hosts.fontSizeLabel")}
                  min={TERMINAL_FONT_ZOOM_MIN}
                  max={TERMINAL_FONT_ZOOM_MAX}
                  step={1}
                  value={[form.fontSize]}
                  onValueChange={([v]) => setField("fontSize", v)}
                />
              </div>
              {advanced && (
                <>
                  <div className="flex flex-col gap-1">
                    <label className="flex items-center gap-1 text-small font-strong text-fg-dim">
                      {t("hosts.cursorStyleLabel")}
                      <HostDefaultBadge settingKey="cursorStyle" />
                    </label>
                    <Select2
                      value={form.cursorStyle}
                      onChange={(e) =>
                        setField("cursorStyle", e.target.value as CursorStyle)
                      }
                      className={`flex h-control w-full px-3 py-1 text-small outline-none ${kit.content} ${kit.lineBox} ${kit.focusRing}`}
                    >
                      {CURSOR_STYLES.map((s) => (
                        <option key={s.value} value={s.value}>
                          {t(s.labelKey)}
                        </option>
                      ))}
                    </Select2>
                  </div>
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center justify-between">
                      <label className="flex items-center gap-1 text-small font-strong text-fg-dim">
                        {t("hosts.letterSpacingPx")}
                        <HostDefaultBadge settingKey="letterSpacing" />
                      </label>
                      <span className="text-small text-fg-dim tabular-nums">
                        {form.letterSpacing}px
                      </span>
                    </div>
                    <Slider
                      aria-label={t("hosts.letterSpacingPx")}
                      min={-2}
                      max={10}
                      step={0.5}
                      value={[form.letterSpacing]}
                      onValueChange={([v]) => setField("letterSpacing", v)}
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center justify-between">
                      <label className="flex items-center gap-1 text-small font-strong text-fg-dim">
                        {t("hosts.paddingPx")}
                        <HostDefaultBadge settingKey="padding" />
                      </label>
                      <span className="text-small text-fg-dim tabular-nums">
                        {form.padding}px
                      </span>
                    </div>
                    <Slider
                      aria-label={t("hosts.paddingPx")}
                      min={0}
                      max={MAX_TERMINAL_PADDING}
                      step={1}
                      value={[form.padding]}
                      onValueChange={([v]) => setField("padding", v)}
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center justify-between">
                      <label className="flex items-center gap-1 text-small font-strong text-fg-dim">
                        {t("hosts.lineHeightLabel")}
                        <HostDefaultBadge settingKey="lineHeight" />
                      </label>
                      <span className="text-small text-fg-dim tabular-nums">
                        {form.lineHeight.toFixed(1)}
                      </span>
                    </div>
                    <Slider
                      aria-label={t("hosts.lineHeightLabel")}
                      min={1.0}
                      max={2.0}
                      step={0.1}
                      value={[form.lineHeight]}
                      onValueChange={([v]) => setField("lineHeight", v)}
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="flex items-center gap-1 text-small font-strong text-fg-dim">
                      {t("hosts.bellStyleLabel")}
                      <HostDefaultBadge settingKey="bellStyle" />
                    </label>
                    <Select2
                      value={form.bellStyle}
                      onChange={(e) =>
                        setField("bellStyle", e.target.value as BellStyle)
                      }
                      className={`flex h-control w-full px-3 py-1 text-small outline-none ${kit.content} ${kit.lineBox} ${kit.focusRing}`}
                    >
                      {BELL_STYLES.map((b) => (
                        <option key={b.value} value={b.value}>
                          {t(b.labelKey)}
                        </option>
                      ))}
                    </Select2>
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="flex items-center gap-1 text-small font-strong text-fg-dim">
                      {t("hosts.backspaceModeLabel")}
                      <HostDefaultBadge settingKey="backspaceMode" />
                    </label>
                    <Select2
                      value={form.backspaceMode}
                      onChange={(e) =>
                        setField(
                          "backspaceMode",
                          e.target.value as BackspaceMode,
                        )
                      }
                      className={`flex h-control w-full px-3 py-1 text-small outline-none ${kit.content} ${kit.lineBox} ${kit.focusRing}`}
                    >
                      <option value="normal">
                        {t("hosts.backspaceModeNormal")}
                      </option>
                      <option value="control-h">
                        {t("hosts.backspaceModeControlH")}
                      </option>
                    </Select2>
                  </div>
                </>
              )}
            </div>
          </>
          {form.theme === "custom" && (
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-2">
                  <label className="shrink-0 text-small font-strong text-fg-dim">
                    {t("hosts.savedThemesLabel")}
                  </label>
                  <Input
                    value={themeName}
                    onChange={(e) => setThemeName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void handleSaveAsGlobalTheme();
                      }
                    }}
                    placeholder={t("hosts.saveGlobalThemeNamePrompt")}
                    disabled={!form.customThemeColors}
                    className="h-control min-w-0 flex-1 text-small"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-control text-small"
                    disabled={
                      savingTheme ||
                      !form.customThemeColors ||
                      !themeName.trim()
                    }
                    onClick={handleSaveAsGlobalTheme}
                  >
                    {t("hosts.saveAsGlobalTheme")}
                  </Button>
                </div>
                {savedThemes.length === 0 ? (
                  <p className="text-small text-fg-dim">
                    {t("hosts.noSavedThemes")}
                  </p>
                ) : (
                  <div className="flex flex-col gap-1">
                    {savedThemes.map((theme) => (
                      <div
                        key={theme.id}
                        className={`flex items-center justify-between gap-2 px-2 py-1 ${kit.lineBox}`}
                      >
                        <button
                          type="button"
                          title={t("hosts.applyGlobalThemeTooltip")}
                          onClick={() => handleApplyGlobalTheme(theme.id)}
                          className="flex items-center gap-2 text-small text-left flex-1 min-w-0 hover:text-fg"
                        >
                          <span
                            className={`size-icon shrink-0 ${kit.lineBox}`}
                            style={{
                              background: theme.colors.background,
                            }}
                          />
                          <span className="truncate">{theme.name}</span>
                        </button>
                        <button
                          type="button"
                          title={t("hosts.deleteGlobalThemeTooltip")}
                          onClick={() => handleDeleteGlobalTheme(theme.id)}
                          className="text-fg-dim hover:text-error shrink-0"
                        >
                          <XIcon className="size-icon" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-1 text-small font-strong text-fg-dim">
                  {t("hosts.customThemeColors")}
                  <HostDefaultBadge settingKey="customThemeColors" />
                </label>
                <button
                  type="button"
                  title={t("hosts.customThemeResetTooltip")}
                  onClick={() =>
                    setField("customThemeColors", {
                      ...TERMINAL_THEMES.termixDark.colors,
                    })
                  }
                  className="text-small text-fg-dim hover:text-fg"
                >
                  {t("hosts.customThemeResetTooltip")}
                </button>
              </div>
              {(
                [
                  ["background", "customThemeBackground"],
                  ["foreground", "customThemeForeground"],
                  ["cursor", "customThemeCursor"],
                  ["cursorAccent", "customThemeCursorAccent"],
                  ["selectionBackground", "customThemeSelection"],
                ] as const
              ).map(([key, labelKey]) => (
                <div
                  key={key}
                  className="flex items-center justify-between gap-2"
                >
                  <label className="text-small text-fg-dim min-w-0 flex-1">
                    {t(`hosts.${labelKey}`)}
                  </label>
                  <div className="flex items-center gap-1">
                    <input
                      type="color"
                      value={
                        form.customThemeColors?.[key] ??
                        TERMINAL_THEMES.termixDark.colors[key]
                      }
                      onChange={(e) =>
                        setField("customThemeColors", {
                          ...(form.customThemeColors ??
                            TERMINAL_THEMES.termixDark.colors),
                          [key]: e.target.value,
                        })
                      }
                      className={`h-control w-action-row cursor-pointer p-0 ${kit.content} ${kit.lineBox}`}
                    />
                    <span className="text-small font-mono text-fg-dim w-short-field tabular-nums">
                      {form.customThemeColors?.[key] ??
                        TERMINAL_THEMES.termixDark.colors[key]}
                    </span>
                  </div>
                </div>
              ))}
              <label className="text-small font-strong text-fg-dim mt-1">
                {t("hosts.customThemeAnsiColors")}
              </label>
              <div className="grid grid-cols-2 gap-x-4 gap-y-2">
                {(
                  [
                    ["black", "customThemeBlack"],
                    ["brightBlack", "customThemeBrightBlack"],
                    ["red", "customThemeRed"],
                    ["brightRed", "customThemeBrightRed"],
                    ["green", "customThemeGreen"],
                    ["brightGreen", "customThemeBrightGreen"],
                    ["yellow", "customThemeYellow"],
                    ["brightYellow", "customThemeBrightYellow"],
                    ["blue", "customThemeBlue"],
                    ["brightBlue", "customThemeBrightBlue"],
                    ["magenta", "customThemeMagenta"],
                    ["brightMagenta", "customThemeBrightMagenta"],
                    ["cyan", "customThemeCyan"],
                    ["brightCyan", "customThemeBrightCyan"],
                    ["white", "customThemeWhite"],
                    ["brightWhite", "customThemeBrightWhite"],
                  ] as const
                ).map(([key, labelKey]) => (
                  <div
                    key={key}
                    className="flex items-center justify-between gap-2"
                  >
                    <label className="text-small text-fg-dim min-w-0 flex-1 truncate">
                      {t(`hosts.${labelKey}`)}
                    </label>
                    <div className="flex items-center gap-1">
                      <input
                        type="color"
                        value={
                          form.customThemeColors?.[key] ??
                          TERMINAL_THEMES.termixDark.colors[key]
                        }
                        onChange={(e) =>
                          setField("customThemeColors", {
                            ...(form.customThemeColors ??
                              TERMINAL_THEMES.termixDark.colors),
                            [key]: e.target.value,
                          })
                        }
                        className={`h-control w-action-row cursor-pointer p-0 ${kit.content} ${kit.lineBox}`}
                      />
                      <span className="text-small font-mono text-fg-dim w-short-field tabular-nums">
                        {form.customThemeColors?.[key] ??
                          TERMINAL_THEMES.termixDark.colors[key]}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
          {advanced && (
            <>
              <SettingRow
                label={t("hosts.cursorBlinking")}
                defaultKey="cursorBlink"
                description={t("hosts.cursorBlinkingDesc")}
              >
                <FakeSwitch
                  checked={form.cursorBlink}
                  onChange={(v) => setField("cursorBlink", v)}
                />
              </SettingRow>
              <SettingRow
                label={t("hosts.rightClickSelectsWordLabel")}
                defaultKey="rightClickSelectsWord"
                description={t("hosts.rightClickSelectsWordShortDesc")}
              >
                <FakeSwitch
                  checked={form.rightClickSelectsWord}
                  onChange={(v) => setField("rightClickSelectsWord", v)}
                />
              </SettingRow>
              <SettingRow
                label={t("hosts.wheelZoomLabel")}
                defaultKey="wheelZoom"
                description={t("hosts.wheelZoomShortDesc")}
              >
                <FakeSwitch
                  checked={form.wheelZoom}
                  onChange={(v) => setField("wheelZoom", v)}
                />
              </SettingRow>
              <SettingRow
                label={t("hosts.macOptionIsMetaLabel")}
                defaultKey="macOptionIsMeta"
                description={t("hosts.macOptionIsMetaShortDesc")}
              >
                <FakeSwitch
                  checked={form.macOptionIsMeta}
                  onChange={(v) => setField("macOptionIsMeta", v)}
                />
              </SettingRow>
              <SettingRow
                label={t("hosts.syntaxHighlightingLabel")}
                defaultKey="syntaxHighlighting"
                description={t("hosts.syntaxHighlightingDesc")}
              >
                <FakeSwitch
                  checked={form.syntaxHighlighting}
                  onChange={(v) => setField("syntaxHighlighting", v)}
                />
              </SettingRow>
              {form.syntaxHighlighting && (
                <div className="flex flex-col ml-4">
                  {(
                    [
                      [
                        "logLevels",
                        "syntaxCategoryLogLevels",
                        "syntaxCategoryLogLevelsDesc",
                      ],
                      [
                        "paths",
                        "syntaxCategoryPaths",
                        "syntaxCategoryPathsDesc",
                      ],
                      [
                        "timestamps",
                        "syntaxCategoryTimestamps",
                        "syntaxCategoryTimestampsDesc",
                      ],
                      [
                        "ipAddresses",
                        "syntaxCategoryIpAddresses",
                        "syntaxCategoryIpAddressesDesc",
                      ],
                      ["urls", "syntaxCategoryUrls", "syntaxCategoryUrlsDesc"],
                      [
                        "numbers",
                        "syntaxCategoryNumbers",
                        "syntaxCategoryNumbersDesc",
                      ],
                    ] as const
                  ).map(([key, labelKey, descKey]) => (
                    <SettingRow
                      key={key}
                      defaultKey="syntaxHighlightingOptions"
                      label={t(`hosts.${labelKey}`)}
                      description={t(`hosts.${descKey}`)}
                    >
                      <FakeSwitch
                        checked={form.syntaxHighlightingOptions?.[key] ?? true}
                        onChange={(v) =>
                          setField("syntaxHighlightingOptions", {
                            ...form.syntaxHighlightingOptions,
                            [key]: v,
                          })
                        }
                      />
                    </SettingRow>
                  ))}
                </div>
              )}
              <div className="flex flex-col gap-1">
                <label className="flex items-center gap-1 text-small font-strong text-fg-dim">
                  {t("hosts.backgroundImageLabel")}
                  <HostDefaultBadge settingKey="backgroundImage" />
                </label>
                <p className="text-small text-fg-dim">
                  {t("hosts.backgroundImageDesc")}
                </p>
                <input
                  type="url"
                  value={form.backgroundImage}
                  onChange={(e) => setField("backgroundImage", e.target.value)}
                  placeholder="https://example.com/image.jpg"
                  className={`flex h-control w-full px-3 py-1 text-small outline-none font-mono ${kit.content} ${kit.lineBox} ${kit.focusRing}`}
                />
              </div>
              {form.backgroundImage && (
                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between">
                    <label className="flex items-center gap-1 text-small font-strong text-fg-dim">
                      {t("hosts.backgroundImageOpacityLabel")}
                      <HostDefaultBadge settingKey="backgroundImageOpacity" />
                    </label>
                    <span className="text-small text-fg-dim tabular-nums">
                      {Math.round(form.backgroundImageOpacity * 100)}%
                    </span>
                  </div>
                  <Slider
                    aria-label={t("hosts.backgroundImageOpacityLabel")}
                    min={0.05}
                    max={1}
                    step={0.05}
                    value={[form.backgroundImageOpacity]}
                    onValueChange={([v]) =>
                      setField("backgroundImageOpacity", v)
                    }
                  />
                </div>
              )}
            </>
          )}
        </div>
      </SectionCard>

      {advanced && <TerminalBehaviorSettings form={form} setField={setField} />}
    </>
  );
}
