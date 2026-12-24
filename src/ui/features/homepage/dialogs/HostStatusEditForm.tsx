import { useHosts, useTranslation } from "@/app-api";
import type {
  HostMetricKey,
  HostStatusConfig,
  WidgetEditFormProps,
} from "../types.js";
import { Select } from "@/components/select";
import { Checkbox } from "@/components/checkbox";

const METRIC_OPTIONS: { key: HostMetricKey; labelKey: string }[] = [
  { key: "cpu", labelKey: "homepage.metricCpu" },
  { key: "memory", labelKey: "homepage.metricMemory" },
  { key: "disk", labelKey: "homepage.metricDisk" },
  { key: "uptime", labelKey: "homepage.metricUptime" },
  { key: "system", labelKey: "homepage.metricSystem" },
  { key: "network", labelKey: "homepage.metricNetwork" },
  { key: "processes", labelKey: "homepage.metricProcesses" },
];

export function HostStatusEditForm({
  config,
  onChange,
}: WidgetEditFormProps<HostStatusConfig>) {
  const { t } = useTranslation();
  const { hosts: allHosts } = useHosts();
  const hosts = allHosts.filter((h) => h.statusCheckEnabled !== false);

  const shownMetrics: HostMetricKey[] = config.shownMetrics?.length
    ? config.shownMetrics
    : config.showMetrics !== false
      ? ["cpu", "memory", ...(config.showDisk ? ["disk" as HostMetricKey] : [])]
      : [];

  function toggleMetric(key: HostMetricKey) {
    const next = shownMetrics.includes(key)
      ? shownMetrics.filter((k) => k !== key)
      : [...shownMetrics, key];
    onChange({ ...config, shownMetrics: next });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("common.host")}
        </label>
        <Select
          aria-label={t("common.host")}
          value={config.hostId || ""}
          onChange={(e) =>
            onChange({ ...config, hostId: parseInt(e.target.value) || 0 })
          }
        >
          <option value="">{t("common.selectHost")}</option>
          {hosts.map((h) => (
            <option key={h.id} value={h.id}>
              {h.name}
            </option>
          ))}
        </Select>
      </div>

      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.displayedMetrics")}
        </label>
        <div
          role="group"
          aria-label={t("homepage.displayedMetrics")}
          className="flex flex-col gap-1"
        >
          {METRIC_OPTIONS.map(({ key, labelKey }) => (
            <label
              key={key}
              className="flex items-center gap-2 cursor-pointer select-none"
            >
              <Checkbox
                checked={shownMetrics.includes(key)}
                onCheckedChange={() => toggleMetric(key)}
              />
              <span className="text-small text-fg">{t(labelKey)}</span>
            </label>
          ))}
        </div>
      </div>
    </div>
  );
}
