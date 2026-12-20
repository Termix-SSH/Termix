import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  usePluginApi,
  useTranslation,
  type SettingsComponentProps,
} from "@/app-api";
import { Button } from "@/components/button";

import { kit } from "@/components/kit-looks";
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
  const muted = "text-small text-fg-dim";

  return (
    <div className={`flex flex-col gap-2 p-2 ${kit.hoverFill} ${kit.lineBox}`}>
      <span className="text-small font-strong">{t("status.title")}</span>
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
            <span className="text-small text-error">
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
          <pre
            className={`max-h-[60vh] overflow-auto p-2 text-small ${kit.hoverFill} ${kit.lineBox}`}
          >
            {JSON.stringify(preview, null, 2)}
          </pre>
        </>
      )}
    </div>
  );
}
