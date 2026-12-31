import { formatNumber } from "@/lib/format";
import { useCardSettings } from "@/features/host-metrics/card-settings-context.js";
import { Card } from "@/components/card";
import { type ServerMetrics } from "../../../../types/host-metrics/metrics.js";
import { ClockIcon } from "@/components/icons";
import { useTranslation } from "@/app-api";

export function UptimeCard({ metrics }: { metrics: ServerMetrics | null }) {
  const { t } = useTranslation();
  const settings = useCardSettings();
  const uptime = metrics?.uptime;

  return (
    <Card
      title={t("hostMetrics.uptime")}
      icon={<ClockIcon className="size-icon" />}
    >
      <div className="flex h-full flex-col justify-center gap-2">
        <span className="text-title font-strong text-link md:text-title">
          {uptime?.formatted ?? "N/A"}
        </span>
        {settings.showDetails !== false && uptime?.seconds != null && (
          <span className="font-mono text-small text-fg-dim">
            {formatNumber(Math.floor(uptime.seconds))}{" "}
            {t("hostMetrics.seconds")}
          </span>
        )}
      </div>
    </Card>
  );
}
