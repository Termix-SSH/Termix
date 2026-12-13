import { useMemo, useState } from "react";
import { useConfirm } from "@/components/surface/surface-scope";
import { Button } from "@/components/button";
import { useUiPreferencesContext } from "@/contexts/UiPreferencesContext";
import { applyPresetSideEffects } from "@/lib/apply-ui-preset";
import { pluginName } from "@/lib/plugin-i18n";
import { usePluginStore } from "@/plugin-host/plugin-store";
import {
  UI_AREA_KEYS,
  type UiAreaKey,
  type UiPreset,
} from "@/types/ui-preferences";
import { useTranslation } from "@/app-api";
import {
  Check,
  Gauge,
  Layers,
  RotateCcw,
  Sparkles,
  Wrench,
} from "lucide-react";
import { useInterfaceLocked } from "../InterfaceDefaultsSync";

const SELECTABLE_PRESETS: Exclude<UiPreset, "custom">[] = [
  "simple",
  "balanced",
  "advanced",
];

const PRESET_ICONS = {
  simple: Sparkles,
  balanced: Gauge,
  advanced: Wrench,
} as const;

export function InterfacePresetSettings({
  onRunSetupAgain,
}: {
  onRunSetupAgain?: () => void;
}) {
  const { t } = useTranslation();
  const ctx = useUiPreferencesContext();
  const confirm = useConfirm();
  const [applying, setApplying] = useState(false);
  const locked = useInterfaceLocked();

  // The chosen preset stays highlighted even once knobs diverge from it --
  // the customizations are listed separately below.
  const activeLabel = ctx?.preferences.preset ?? "balanced";

  const pluginStore = usePluginStore();
  const customizedAreas = useMemo(() => {
    if (!ctx) return [] as Array<{ key: string; label: string }>;
    const overrides = ctx.preferences.overrides as Record<
      string,
      Record<string, unknown> | undefined
    >;
    const core = UI_AREA_KEYS.filter(
      (area) => Object.keys(overrides[area] ?? {}).length > 0,
    ).map((area) => ({
      key: area as string,
      label: t(`newUi.sidebar.userProfile.uiArea_${area}`),
    }));
    // A plugin's own area is labelled with the plugin's name.
    const plugins = Object.keys(overrides)
      .filter(
        (area) =>
          area.startsWith("plugin:") &&
          Object.keys(overrides[area] ?? {}).length > 0,
      )
      .map((area) => {
        const pluginId = area.slice("plugin:".length);
        const summary = pluginStore.records.get(pluginId)?.summary;
        return {
          key: area,
          label: summary ? pluginName(t, summary) : pluginId,
        };
      });
    return [...core, ...plugins];
  }, [ctx, pluginStore, t]);

  if (!ctx) return null;

  async function choosePreset(preset: Exclude<UiPreset, "custom">) {
    const ok = await confirm({
      title: t("newUi.sidebar.userProfile.presetConfirmTitle", {
        preset: t(`newUi.sidebar.userProfile.preset_${preset}`),
      }),
      description: t("newUi.sidebar.userProfile.presetConfirmDesc"),
      confirmLabel: t("newUi.sidebar.userProfile.presetConfirmApply"),
      destructive: false,
    });
    if (!ok) return;
    setApplying(true);
    try {
      ctx.setPreset(preset);
      // Picking a preset is a deliberate reset, so any knob the user had
      // pinned goes back to following the preset.
      ctx.clearAllOverrides();
      await applyPresetSideEffects(preset);
    } finally {
      setApplying(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-[10px] text-muted-foreground">
        {locked
          ? t("settings.interfaceDefaults.lockedNote")
          : t("newUi.sidebar.userProfile.interfacePresetDesc")}
      </p>

      {/* Stacked rather than a grid: this panel lives in the sidebar, which
          can be as narrow as 160px, so side-by-side cards would wrap. */}
      <div className="flex flex-col gap-1.5">
        {SELECTABLE_PRESETS.map((preset) => {
          const Icon = PRESET_ICONS[preset];
          const active = activeLabel === preset;
          return (
            <button
              key={preset}
              type="button"
              disabled={applying || locked}
              onClick={() => void choosePreset(preset)}
              aria-pressed={active}
              className={`flex w-full items-start gap-2 border p-2 text-left transition-colors ${
                active
                  ? "border-accent-brand bg-accent-brand/10"
                  : "border-border hover:bg-muted/40"
              }`}
            >
              <Icon
                size={13}
                className={`mt-0.5 shrink-0 ${
                  active ? "text-accent-brand" : "text-muted-foreground"
                }`}
              />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-xs font-semibold">
                  {t(`newUi.sidebar.userProfile.preset_${preset}`)}
                </span>
                <span className="text-[10px] leading-snug text-muted-foreground">
                  {t(`newUi.sidebar.userProfile.preset_${preset}_desc`)}
                </span>
              </span>
              {active && (
                <Check
                  size={12}
                  className="mt-0.5 shrink-0 text-accent-brand"
                />
              )}
            </button>
          );
        })}
      </div>

      {customizedAreas.length > 0 && (
        <div className="flex flex-col gap-1 border border-border bg-muted/20 p-2">
          <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
            <Layers size={11} className="shrink-0" />
            <span className="min-w-0 truncate">
              {t("newUi.sidebar.userProfile.presetOverridesTitle")}
            </span>
          </span>
          {customizedAreas.map((area) => (
            <div
              key={area.key}
              className="flex items-center justify-between gap-2 py-0.5"
            >
              <span className="min-w-0 flex-1 truncate text-xs">
                {area.label}
              </span>
              <button
                type="button"
                onClick={() => ctx.clearArea(area.key as UiAreaKey)}
                className="shrink-0 text-[10px] text-muted-foreground underline underline-offset-2 hover:text-foreground"
              >
                {t("newUi.sidebar.userProfile.presetRevertArea")}
              </button>
            </div>
          ))}
          <Button
            variant="outline"
            size="sm"
            className="mt-1 h-7 w-full text-[10px]"
            onClick={() => ctx.clearAllOverrides()}
          >
            <RotateCcw size={11} />
            {t("newUi.sidebar.userProfile.presetClearOverrides")}
          </Button>
        </div>
      )}

      {onRunSetupAgain && (
        <div className="flex flex-col gap-1.5 border-t border-border pt-3">
          <span className="text-[10px] leading-snug text-muted-foreground">
            {t("newUi.sidebar.userProfile.runSetupAgainDesc")}
          </span>
          <Button
            variant="outline"
            size="sm"
            className="h-7 w-full text-[10px]"
            onClick={onRunSetupAgain}
          >
            {t("newUi.sidebar.userProfile.runSetupAgainButton")}
          </Button>
        </div>
      )}
    </div>
  );
}
