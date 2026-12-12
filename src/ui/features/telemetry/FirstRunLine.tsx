import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Switch } from "@/components/switch";
import { updatePluginAdminSettings } from "@/api/plugins-api";
import { createPluginApi } from "@/lib/plugin-transport";
import type { TelemetryStatus } from "./StatusSetting";

/** The one line a new install sees about usage stats, with its off switch. */
export function FirstRunLine() {
  const { t } = useTranslation();
  const [status, setStatus] = useState<TelemetryStatus | null>(null);

  useEffect(() => {
    let live = true;
    createPluginApi("telemetry")
      .get<TelemetryStatus>("/status")
      .then(({ data }) => live && setStatus(data))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  if (!status) return null;

  const toggle = async (enabled: boolean) => {
    setStatus({ ...status, enabled });
    try {
      await updatePluginAdminSettings("telemetry", { enabled });
    } catch {
      setStatus({ ...status });
      toast.error(t("features.telemetry.firstRun.saveFailed"));
    }
  };

  return (
    <div className="flex items-center justify-between gap-3 border border-border bg-card p-2.5">
      <span className="text-[11px] leading-snug text-muted-foreground">
        {t("features.telemetry.firstRun.text")}
      </span>
      <Switch
        checked={status.enabled}
        disabled={status.locked}
        onCheckedChange={(on) => void toggle(on)}
        aria-label={t("features.telemetry.settings.enabled.label")}
      />
    </div>
  );
}
