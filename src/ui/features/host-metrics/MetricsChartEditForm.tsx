import { Select2 } from "@/components/select2";
import { Checkbox } from "@/components/checkbox";
import { useHosts, useTranslation } from "@/app-api";
import type {
  MetricsChartConfig,
  MetricsChartMetric,
  MetricsChartRange,
  WidgetEditFormProps,
} from "../../../types/host-metrics/homepage.js";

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
        <label className="text-xs font-medium text-muted-foreground">
          {t("homeWidgets.host")}
        </label>
        <Select2
          value={config.hostId}
          onChange={(e) =>
            onChange({ ...config, hostId: Number(e.target.value) })
          }
          className="h-8 text-xs bg-background border border-border px-2 text-foreground"
        >
          <option value={0}>{t("homeWidgets.selectHost")}</option>
          {hosts.map((h) => (
            <option key={h.id} value={h.id}>
              {h.name}
            </option>
          ))}
        </Select2>
      </div>

      <div className="flex flex-col gap-1">
        <label className="text-xs font-medium text-muted-foreground">
          {t("homeWidgets.chartMetric")}
        </label>
        <div className="flex flex-wrap gap-1">
          {METRICS.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => onChange({ ...config, metric: m.id })}
              className={`px-2 py-0.5 text-[10px] font-medium border transition-colors ${config.metric === m.id ? "bg-accent-brand border-accent-brand text-white" : "border-border text-muted-foreground hover:border-accent-brand/50"}`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <label className="text-xs font-medium text-muted-foreground">
          {t("homeWidgets.metricRange")}
        </label>
        <div className="flex gap-1">
          {RANGES.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => onChange({ ...config, range: r.id })}
              className={`px-2 py-0.5 text-[10px] font-medium border transition-colors ${config.range === r.id ? "bg-accent-brand border-accent-brand text-white" : "border-border text-muted-foreground hover:border-accent-brand/50"}`}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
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
