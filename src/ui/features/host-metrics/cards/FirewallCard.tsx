import { useCardSettings } from "@/features/host-metrics/card-settings-context.js";
import { CardNoteLine } from "./CardNoteLine";
import { StatRow } from "@/components/charts";
import { kit } from "@/components/kit-looks";
import { Card } from "@/components/card";
import { type ServerMetrics } from "../../../../types/host-metrics/metrics.js";
import { ShieldCheckIcon } from "@/components/icons";
import { useTranslation } from "@/app-api";

export function FirewallCard({ metrics }: { metrics: ServerMetrics | null }) {
  const { t } = useTranslation();
  const settings = useCardSettings();
  const fw = metrics?.firewall;

  const totalRules =
    fw?.chains?.reduce(
      (sum, c) => sum + (c.ruleCount ?? c.rules?.length ?? 0),
      0,
    ) ?? 0;
  // Profiles and whole firewalls, which have a state of their own.
  const rows = ["windows", "pf", "ipfw", "alf"].includes(fw?.type ?? "")
    ? (fw?.chains ?? [])
    : [];

  return (
    <Card
      title={t("hostMetrics.firewall.title")}
      icon={<ShieldCheckIcon className="size-icon" />}
    >
      {(!fw || fw.type === "none") && metrics?.unavailable?.firewall ? (
        <CardNoteLine note={metrics.unavailable.firewall} />
      ) : !fw || fw.type === "none" ? (
        <span className="text-small text-fg-dim">
          {t("hostMetrics.firewall.noData")}
        </span>
      ) : (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <span
              className={`text-small font-strong ${
                fw.status === "active" ? "text-link" : "text-fg-dim"
              }`}
            >
              {fw.status === "inactive"
                ? t("hostMetrics.firewall.inactive")
                : fw.status}
            </span>
            {/* The rows already name the Windows and macOS firewalls. */}
            {fw.type !== "windows" && fw.type !== "alf" && (
              <span className="font-mono text-small text-fg-dim">
                {fw.type}
              </span>
            )}
          </div>
          {settings.showDetails !== false && rows.length > 0 && (
            <div className={`flex flex-col ${kit.linesBetween}`}>
              {rows.map((chain) => (
                <StatRow
                  key={chain.name}
                  label={chain.name}
                  value={
                    chain.ruleCount === undefined
                      ? chain.policy
                      : `${chain.policy} | ${chain.ruleCount} ${t("hostMetrics.firewall.rules")}`
                  }
                  mono
                />
              ))}
            </div>
          )}
          {settings.showDetails !== false && rows.length === 0 && (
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
    </Card>
  );
}
