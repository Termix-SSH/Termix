import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { setRegistryEnabled } from "@/api/plugins-api";
import { Notice } from "./plugin-list";
import type { PluginEntry } from "./plugin-model";
import type { PluginsManager } from "./use-plugins-manager";
import { useCommunityConsent } from "./use-plugin-switch";

/** Shown in Browse while the community registry is off. */
export function CommunityOffLine({ manager }: { manager: PluginsManager }) {
  const { t } = useTranslation();
  const ask = useCommunityConsent();
  const [busy, setBusy] = useState(false);
  if (
    manager.managedByServer ||
    manager.registries.length === 0 ||
    manager.registries.some((entry) => entry.id === "community")
  ) {
    return null;
  }
  const turnOn = async () => {
    if (!(await ask())) return;
    setBusy(true);
    try {
      await setRegistryEnabled("community", true);
      await manager.refresh();
    } catch (error) {
      toast.error(
        t("plugins.manager.registries.changeFailed", {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <Notice
      tone="info"
      action={
        <Button disabled={busy} onClick={() => void turnOn()}>
          {t("plugins.manager.communityTurnOn")}
        </Button>
      }
    >
      {t("plugins.manager.communityOff")}
    </Notice>
  );
}

/** The plugin page's notes on an old official plugin and who took it over. */
export function MaintenanceNotice({
  plugin,
  manager,
}: {
  plugin: PluginEntry;
  manager: PluginsManager;
}) {
  const { t } = useTranslation();
  const { adoption } = plugin;
  const busy = manager.busy.has(plugin.id) || manager.busy.has("*");
  return (
    <>
      {!plugin.maintained && (
        <Notice tone="info">{t("plugins.manager.consent.unmaintained")}</Notice>
      )}
      {plugin.notice && <Notice>{plugin.notice}</Notice>}
      {adoption && (
        <Notice
          tone="info"
          action={
            (adoption.active || adoption.version !== null) && (
              <Button
                disabled={busy || manager.managedByServer}
                title={
                  adoption.active
                    ? t("plugins.manager.unmaintained.switchBackHint")
                    : t("plugins.manager.unmaintained.switchHint", {
                        developer: adoption.developer,
                      })
                }
                onClick={() => manager.requestSwitch(plugin)}
              >
                {adoption.active
                  ? t("plugins.manager.unmaintained.switchBack")
                  : t("plugins.manager.unmaintained.switch")}
              </Button>
            )
          }
        >
          <span title={adoption.repository}>
            {t("plugins.manager.unmaintained.newMaintainer", {
              developer: adoption.developer,
            })}
          </span>
        </Notice>
      )}
    </>
  );
}
