import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { Switch } from "@/components/switch";
import { useConfirm } from "@/components/surface/surface-scope";
import { getDeveloperMode, setDeveloperMode } from "@/api/plugins-api";
import { OPEN_PLUGINS_EVENT } from "@/plugins/open-plugins";
import { Advanced, Block, Muted, PlaceBody, SettingRow } from "../parts";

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
  const { t } = useTranslation();
  return (
    <PlaceBody>
      <Block title={t("settings.place.plugins")}>
        <SettingRow
          id="plugins.open"
          label={t("settings.plugins.open")}
          hint={t("settings.plugins.openHint")}
        >
          <Button
            onClick={() =>
              window.dispatchEvent(new CustomEvent(OPEN_PLUGINS_EVENT))
            }
          >
            {t("settings.plugins.openButton")}
          </Button>
        </SettingRow>
        <Advanced>
          <DeveloperMode />
        </Advanced>
      </Block>
    </PlaceBody>
  );
}
