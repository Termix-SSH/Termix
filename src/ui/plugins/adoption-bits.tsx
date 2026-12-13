import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Info, TriangleAlert } from "lucide-react";
import { Button } from "@/components/button";
import { setRegistryEnabled } from "@/api/plugins-api";
import { cn } from "@/lib/utils";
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
    <div className="flex items-center gap-2 border-b border-border px-3 py-1.5 text-[11px] text-muted-foreground">
      <span className="min-w-0 truncate">
        {t("plugins.manager.communityOff")}
      </span>
      <Button
        variant="link"
        size="xs"
        className="h-auto p-0 text-[11px] text-accent-brand"
        disabled={busy}
        onClick={() => void turnOn()}
      >
        {t("plugins.manager.communityTurnOn")}
      </Button>
    </div>
  );
}

/** "New maintainer: name" with its one Switch button, or Switch back. */
export function AdoptionLine({
  plugin,
  manager,
  className,
}: {
  plugin: PluginEntry;
  manager: PluginsManager;
  className?: string;
}) {
  const { t } = useTranslation();
  const adoption = plugin.adoption;
  if (!adoption) return null;
  const busy = manager.busy.has(plugin.id) || manager.busy.has("*");
  const offerSwitch = adoption.active || adoption.version !== null;
  return (
    <div
      className={cn("flex min-w-0 items-center gap-2 text-[11px]", className)}
      onClick={(event) => event.stopPropagation()}
    >
      <span
        className="min-w-0 flex-1 truncate text-muted-foreground"
        title={adoption.repository}
      >
        {t("plugins.manager.unmaintained.newMaintainer", {
          developer: adoption.developer,
        })}
      </span>
      {offerSwitch && (
        <Button
          variant="outline"
          size="xs"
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
      )}
    </div>
  );
}

/** The plugin page's note on an old official plugin. */
export function MaintenanceNotice({
  plugin,
  manager,
}: {
  plugin: PluginEntry;
  manager: PluginsManager;
}) {
  const { t } = useTranslation();
  if (plugin.maintained && !plugin.notice && !plugin.adoption) return null;
  return (
    <div className="flex flex-col gap-2 bg-muted/30 px-3 py-2.5">
      {!plugin.maintained && (
        <div className="flex items-start gap-2">
          <Info className="mt-px size-3.5 shrink-0 text-muted-foreground" />
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-xs font-medium">
              {t("plugins.manager.unmaintained.label")}
            </span>
            <span className="text-[11px] leading-snug text-muted-foreground">
              {t("plugins.manager.consent.unmaintained")}
            </span>
          </div>
        </div>
      )}
      {plugin.notice && (
        <div className="flex items-start gap-2">
          <TriangleAlert className="mt-px size-3.5 shrink-0 text-warning" />
          <span className="text-[11px] leading-snug text-foreground">
            {plugin.notice}
          </span>
        </div>
      )}
      <AdoptionLine plugin={plugin} manager={manager} className="pl-5.5" />
    </div>
  );
}
