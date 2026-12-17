import { useCardSettings } from "../card-settings";
import { MetricCard } from "@/components/metric-card";
import { type ServerMetrics } from "../../../../types/host-metrics/metrics.js";
import { ClockIcon } from "@/components/icons";
import { useTranslation } from "@/app-api";

export function UptimeCard({ metrics }: { metrics: ServerMetrics | null }) {
  const { t } = useTranslation();
  const settings = useCardSettings();
  const uptime = metrics?.uptime;

  return (
    <MetricCard
      title={t("hostMetrics.uptime")}
      icon={<ClockIcon className="size-icon" />}
    >
      <div className="flex h-full flex-col justify-center gap-2">
        <span className="text-title font-strong text-accent md:text-title">
          {uptime?.formatted ?? "N/A"}
        </span>
        {settings.showDetails !== false && uptime?.seconds != null && (
          <span className="font-mono text-small text-fg-dim">
            {Math.floor(uptime.seconds).toLocaleString()}{" "}
            {t("hostMetrics.seconds")}
          </span>
        )}
      </div>
    </MetricCard>
  );
}
