import { useCardSettings } from "../card-settings";
import { MetricCard } from "@/components/metric-card";
import { type ServerMetrics } from "../../../../types/host-metrics/metrics.js";
import { ShieldCheckIcon } from "@/components/icons";
import { useTranslation } from "@/app-api";

export function FirewallCard({ metrics }: { metrics: ServerMetrics | null }) {
  const { t } = useTranslation();
  const settings = useCardSettings();
  const fw = metrics?.firewall;

  const totalRules =
    fw?.chains?.reduce((sum, c) => sum + (c.rules?.length ?? 0), 0) ?? 0;

  return (
    <MetricCard
      title={t("hostMetrics.firewall.title")}
      icon={<ShieldCheckIcon className="size-icon" />}
    >
      {!fw || fw.type === "none" ? (
        <span className="text-small text-fg-dim">
          {t("hostMetrics.firewall.noData")}
        </span>
      ) : (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <span
              className={`text-small font-strong ${
                fw.status === "active" ? "text-accent" : "text-fg-dim"
              }`}
            >
              {fw.status === "inactive"
                ? t("hostMetrics.firewall.inactive")
                : fw.status}
            </span>
            <span className="font-mono text-small text-fg-dim">{fw.type}</span>
          </div>
          {settings.showDetails !== false && (
            <div className="flex items-center gap-4 text-small text-fg-dim">
              <span>
                <span className="font-strong text-fg">
                  {fw.chains?.length ?? 0}
                </span>{" "}
                {t("hostMetrics.firewall.chains")}
              </span>
              <span>
                <span className="font-strong text-fg">{totalRules}</span>{" "}
                {t("hostMetrics.firewall.rules")}
              </span>
            </div>
          )}
        </div>
      )}
    </MetricCard>
  );
}
