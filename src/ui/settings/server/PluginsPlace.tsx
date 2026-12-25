import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { PluginsTab } from "@/plugins/PluginsTab";
import { Switch } from "@/components/switch";
import { useConfirm } from "@/components/surface/surface-hooks";
import { getDeveloperMode, setDeveloperMode } from "@/api/plugins-api";
import { useSettings } from "../context";
import { Muted, SettingRow } from "../parts";

/** Lets admins install plugins from a file. Asks before turning it on. */
function DeveloperMode() {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [state, setState] = React.useState<{
    enabled: boolean;
    signedOnly: boolean;
  } | null>(null);
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    getDeveloperMode()
      .then(setState)
      .catch(() => {});
  }, []);

  const set = async (next: boolean) => {
    if (next) {
      const ok = await confirm({
        title: t("plugins.manager.developer.enableTitle"),
        description: t("plugins.manager.developer.enableBody"),
        confirmLabel: t("plugins.manager.developer.enable"),
      });
      if (!ok) return;
    }
    setSaving(true);
    try {
      await setDeveloperMode(next);
      setState((current) =>
        current ? { ...current, enabled: next } : current,
      );
    } catch (error) {
      toast.error(
        t("plugins.manager.errors.developerMode", {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <SettingRow
        id="plugins.developerMode"
        label={t("plugins.manager.developer.title")}
        hint={t("plugins.manager.developer.hint")}
      >
        <Switch
          checked={!!state?.enabled}
          disabled={!state || saving}
          onCheckedChange={(next) => void set(next)}
        />
      </SettingRow>
      {state?.enabled && state.signedOnly && (
        <Muted>{t("plugins.manager.developer.signedOnly")}</Muted>
      )}
    </>
  );
}

/** Settings > Plugins: the Plugins page, and file installs for developers. */
export default function PluginsPlace() {
  const { target, request } = useSettings();
  return (
    <div className="flex h-full min-h-0 flex-col" data-setting="plugins.open">
      <PluginsTab
        advanced={<DeveloperMode />}
        showAdvanced={target === "plugins.developerMode" ? request : undefined}
      />
    </div>
  );
}
