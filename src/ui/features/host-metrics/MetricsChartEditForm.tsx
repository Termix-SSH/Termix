import { Select } from "@/components/select";
import { Checkbox } from "@/components/checkbox";
import { useHosts, useTranslation } from "@/app-api";
import type {
  MetricsChartConfig,
  MetricsChartMetric,
  MetricsChartRange,
} from "../../../types/host-metrics/homepage.js";

import { kit } from "@/components/kit-looks";
import { type WidgetEditFormProps } from "@/registry/homepage-widget";
const METRICS: { id: MetricsChartMetric; label: string }[] = [
  { id: "cpu", label: "CPU" },
  { id: "memory", label: "Memory" },
  { id: "swap", label: "Swap" },
  { id: "disk", label: "Disk" },
  { id: "net_rx", label: "RX MB/s" },
  { id: "net_tx", label: "TX MB/s" },
];

const RANGES: { id: MetricsChartRange; label: string }[] = [
  { id: "15m", label: "15m" },
  { id: "1h", label: "1h" },
  { id: "6h", label: "6h" },
  { id: "24h", label: "24h" },
];

export function MetricsChartEditForm({
  config,
  onChange,
}: WidgetEditFormProps<MetricsChartConfig>) {
  const { t } = useTranslation();
  const { hosts: records } = useHosts();
  const hosts = records.map((host) => ({
    id: Number(host.id),
    name: host.name,
  }));

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homeWidgets.host")}
        </label>
        <Select
          aria-label={t("homeWidgets.host")}
          value={config.hostId}
          onChange={(e) =>
            onChange({ ...config, hostId: Number(e.target.value) })
          }
        >
          <option value={0}>{t("homeWidgets.selectHost")}</option>
          {hosts.map((h) => (
            <option key={h.id} value={h.id}>
              {h.name}
            </option>
          ))}
        </Select>
      </div>

      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homeWidgets.chartMetric")}
        </label>
        <div
          role="group"
          aria-label={t("homeWidgets.chartMetric")}
          className="flex flex-wrap gap-1"
        >
          {METRICS.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => onChange({ ...config, metric: m.id })}
              className={`px-2 py-0 text-small font-strong ${kit.lineBox} ${config.metric === m.id ? `text-accent-fg ${kit.accentFill} ${kit.pickedColor}` : `text-fg-dim ${kit.lineColor} ${kit.hoverPicked}`}`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homeWidgets.metricRange")}
        </label>
        <div
          role="group"
          aria-label={t("homeWidgets.metricRange")}
          className="flex gap-1"
        >
          {RANGES.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => onChange({ ...config, range: r.id })}
              className={`px-2 py-0 text-small font-strong ${kit.lineBox} ${config.range === r.id ? `text-accent-fg ${kit.accentFill} ${kit.pickedColor}` : `text-fg-dim ${kit.lineColor} ${kit.hoverPicked}`}`}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      <label className="flex items-center gap-2 text-small text-fg-dim cursor-pointer">
        <Checkbox
          checked={config.showCurrentValue}
          onCheckedChange={(checked) =>
            onChange({ ...config, showCurrentValue: checked === true })
          }
        />
        {t("homeWidgets.showCurrentValue")}
      </label>
    </div>
  );
}
