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
import { ToolbarSelect } from "@/components/panel-layout";
import { SettingRow } from "../parts";
import { useInterfaceLocked } from "@/features/classic-layout/InterfaceDefaultsSync";

const SELECTABLE_PRESETS: Exclude<UiPreset, "custom">[] = [
  "simple",
  "balanced",
  "advanced",
];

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
    <>
      <SettingRow
        id="layout.preset"
        label={t("settings.interfaceDefaults.look")}
        hint={locked ? t("settings.interfaceDefaults.lockedNote") : undefined}
      >
        <ToolbarSelect
          label={t("settings.interfaceDefaults.look")}
          value={activeLabel}
          disabled={locked || applying}
          onChange={choosePreset}
          options={SELECTABLE_PRESETS.map((value) => ({
            value,
            label: t(`newUi.sidebar.userProfile.preset_${value}`),
          }))}
        />
      </SettingRow>
      {customizedAreas.map((area) => (
        <div key={area.key} className="flex items-center justify-between gap-2">
          <span>{area.label}</span>
          <Button
            disabled={locked}
            onClick={() => ctx.clearArea(area.key as UiAreaKey)}
          >
            {t("newUi.sidebar.userProfile.presetRevertArea")}
          </Button>
        </div>
      ))}
      {!!customizedAreas.length && (
        <div>
          <Button disabled={locked} onClick={() => ctx.clearAllOverrides()}>
            {t("newUi.sidebar.userProfile.presetClearOverrides")}
          </Button>
        </div>
      )}
      <SettingRow
        id="layout.setup"
        label={t("newUi.sidebar.userProfile.runSetupAgainButton")}
        hint={t("newUi.sidebar.userProfile.runSetupAgainDesc")}
      >
        <div>
          <Button onClick={onRunSetupAgain}>
            {t("newUi.sidebar.userProfile.runSetupAgainButton")}
          </Button>
        </div>
      </SettingRow>
    </>
  );
}
