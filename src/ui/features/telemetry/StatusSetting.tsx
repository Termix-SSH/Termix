import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  usePluginApi,
  useTranslation,
  type SettingsComponentProps,
} from "@termix-ssh/plugin-sdk/frontend";
import { Button } from "@/plugin-host/sdk-ui";

export interface TelemetryStatus {
  enabled: boolean;
  locked: boolean;
  lastSentAt: string | null;
  lastError: string | null;
}

/** Whether reports go out, when the last one did, and the next one in full. */
export function StatusSetting({ running }: SettingsComponentProps) {
  const { t } = useTranslation();
  const api = usePluginApi();
  const [status, setStatus] = useState<TelemetryStatus | null>(null);
  const [preview, setPreview] = useState<unknown>(null);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get<TelemetryStatus>("/status");
      setStatus(data);
    } catch {
      setStatus(null);
      toast.error(t("status.loadFailed"));
    }
  }, [api, t]);

  useEffect(() => {
    if (running) void load();
  }, [running, load]);

  async function togglePreview() {
    if (preview !== null) return setPreview(null);
    try {
      setPreview((await api.get("/preview")).data);
    } catch {
      toast.error(t("status.loadFailed"));
    }
  }

  let summary = t("status.off");
  if (status?.locked) {
    summary = status.enabled ? t("status.lockedOn") : t("status.lockedOff");
  } else if (status?.enabled) {
    summary = t("status.on");
  }
  const muted = "text-[10px] text-muted-foreground";

  return (
    <div className="flex flex-col gap-2 border border-border bg-background/50 p-2">
      <span className="text-xs font-medium">{t("status.title")}</span>
      {status && (
        <>
          <span className={muted}>{summary}</span>
          <span className={muted}>
            {status.lastSentAt
              ? t("status.lastSent", {
                  date: new Date(status.lastSentAt).toLocaleString(),
                })
              : t("status.neverSent")}
          </span>
          {status.lastError && (
            <span className="text-[10px] text-destructive">
              {t("status.lastError", { error: status.lastError })}
            </span>
          )}
        </>
      )}
      <div>
        <Button
          type="button"
          variant="outline"
          className="rounded-none"
          disabled={!running}
          onClick={() => void togglePreview()}
        >
          {preview === null ? t("status.preview") : t("status.hidePreview")}
        </Button>
      </div>
      {preview !== null && (
        <>
          <span className={muted}>{t("status.previewDescription")}</span>
          <pre className="max-h-[60vh] overflow-auto border border-border bg-muted/40 p-2 text-[11px]">
            {JSON.stringify(preview, null, 2)}
          </pre>
        </>
      )}
    </div>
  );
}
