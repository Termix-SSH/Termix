import { useCardSettings } from "../card-settings";
import { StatRow } from "@/components/charts";
import { MetricCard } from "@/components/metric-card";
import { type ServerMetrics } from "../../../../types/host-metrics/metrics.js";
import { ServerIcon } from "@/components/icons";
import { useTranslation } from "@/app-api";

import { kit } from "@/components/kit-looks";
export function SystemCard({ metrics }: { metrics: ServerMetrics | null }) {
  const { t } = useTranslation();
  const settings = useCardSettings();
  const system = metrics?.system;
  const uptime = metrics?.uptime;

  const rows = [
    { label: t("hostMetrics.hostname"), value: system?.hostname },
    { label: t("hostMetrics.operatingSystem"), value: system?.os },
    { label: t("hostMetrics.kernel"), value: system?.kernel },
    { label: t("hostMetrics.architecture"), value: system?.arch },
    { label: t("hostMetrics.uptime"), value: uptime?.formatted },
  ].filter((r, i) => r.value && (settings.showDetails !== false || i < 2));

  return (
    <MetricCard
      title={t("hostMetrics.systemInfo")}
      icon={<ServerIcon className="size-icon" />}
      scroll
    >
      {rows.length === 0 ? null : (
        <div className={`flex flex-col ${kit.linesBetween}`}>
          {rows.map(({ label, value }) => (
            <StatRow key={label} label={label} value={value} mono />
          ))}
        </div>
      )}
    </MetricCard>
  );
}
