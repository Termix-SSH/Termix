import { timeZone } from "@/lib/format";
import { useState } from "react";
import { useTranslation } from "@/app-api";
import { Button, ButtonGroup } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
import { InlineView } from "@/components/surface/surface-scope";
import { DownloadIcon } from "@/components/icons";
import { saveFile } from "@/lib/save-file";
import {
  HISTORY_METRICS,
  type HistoryMetric,
} from "../../../../types/host-metrics/series.js";
import type { HostMetricsApi } from "../host-metrics-api";
import { METRIC_LABELS } from "./metric-label";

const RANGES = { "24h": 1, "7d": 7, "30d": 30, "90d": 90 } as const;
type Range = keyof typeof RANGES;

/** Picks a range and metrics of one host's history to save as CSV. */
export function ExportView({
  api,
  hostId,
  onClose,
}: {
  api: HostMetricsApi;
  hostId: number;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [range, setRange] = useState<Range>("24h");
  const [metrics, setMetrics] = useState<HistoryMetric[]>([...HISTORY_METRICS]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const download = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const zone = timeZone();
      saveFile(
        `termix-history-${hostId}.csv`,
        await api.exportHistoryCsv(hostId, {
          days: RANGES[range],
          metrics,
          zone,
        }),
      );
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <InlineView
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      title={t("hostMetrics.exportCsv.title")}
      icon={<DownloadIcon className="size-icon" />}
    >
      <div className="flex flex-col items-start gap-3">
        <p className="text-small text-fg-dim">
          {t("hostMetrics.exportCsv.hint")}
        </p>
        <ButtonGroup
          label={t("hostMetrics.timeRange")}
          value={range}
          onChange={(next) => setRange(next as Range)}
          items={(Object.keys(RANGES) as Range[]).map((id) => ({
            value: id,
            label: id,
          }))}
        />
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-normal font-strong">
            {t("hostMetrics.exportCsv.metrics")}
          </legend>
          {HISTORY_METRICS.map((id) => (
            <label key={id} className="flex items-center gap-2 text-small">
              <Checkbox
                checked={metrics.includes(id)}
                onCheckedChange={(on) =>
                  setMetrics((old) =>
                    on === true
                      ? HISTORY_METRICS.filter(
                          (m) => m === id || old.includes(m),
                        )
                      : old.filter((m) => m !== id),
                  )
                }
              />
              {t(METRIC_LABELS[id])}
            </label>
          ))}
        </fieldset>
        {failed && (
          <div role="alert" className="text-small text-error">
            {t("hostMetrics.exportCsv.failed")}
          </div>
        )}
        <Button
          variant="primary"
          disabled={busy || !metrics.length}
          onClick={() => void download()}
        >
          {t("hostMetrics.exportCsv.download")}
        </Button>
      </div>
    </InlineView>
  );
}
