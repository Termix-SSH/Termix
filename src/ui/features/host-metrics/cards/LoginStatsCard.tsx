import { useCardSettings } from "../card-settings";
import { CardNoteLine } from "./CardNoteLine";
import { Card } from "@/components/card";
import { type ServerMetrics } from "../../../../types/host-metrics/metrics.js";
import { PersonIcon } from "@/components/icons";
import { useTranslation } from "@/app-api";
import { useMetricsClock } from "./SmoothCharts";

import { kit } from "@/components/kit-looks";
export function LoginStatsCard({ metrics }: { metrics: ServerMetrics | null }) {
  const { t } = useTranslation();
  const { timeLocale, hourCycle } = useMetricsClock();
  const settings = useCardSettings();
  const loginStats = metrics?.login_stats;
  const recentLogins = loginStats?.recentLogins ?? [];
  const failedLogins =
    settings.showFailedLogins === false ? [] : (loginStats?.failedLogins ?? []);

  const allLogins = [
    ...recentLogins.map((l) => ({ ...l, status: "success" as const })),
    ...failedLogins.map((l) => ({ ...l, status: "failed" as const })),
  ]
    .sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime())
    .slice(0, 10);

  return (
    <Card
      title={t("hostMetrics.loginStats")}
      icon={<PersonIcon className="size-icon" />}
      maxBodyHeight={360}
    >
      {allLogins.length === 0 && metrics?.unavailable?.login_stats ? (
        <CardNoteLine note={metrics.unavailable.login_stats} />
      ) : allLogins.length === 0 ? (
        <span className="py-2 text-small italic text-fg-dim">
          {t("hostMetrics.noRecentLoginData")}
        </span>
      ) : (
        <div className="flex flex-col gap-2">
          {allLogins.map((login, i) => (
            <div
              key={i}
              className={`flex items-center justify-between rounded-control p-2 ${kit.lineBox} ${login.status === "success" ? `${kit.hoverFill} ${kit.lineColor}` : kit.errorColor}`}
            >
              <div className="flex min-w-0 flex-col">
                <div className="flex items-center gap-1">
                  {login.status === "failed" ? (
                    <PersonIcon className="size-3 shrink-0 text-error" />
                  ) : (
                    <PersonIcon className="size-3 shrink-0 text-accent" />
                  )}
                  <span
                    className={`truncate text-small font-strong ${login.status === "failed" ? "text-error" : ""}`}
                  >
                    {login.user}
                  </span>
                </div>
                <span className="truncate font-mono text-small text-fg-dim">
                  {login.ip}
                </span>
              </div>
              <span className="shrink-0 text-small text-fg-dim">
                {new Date(login.time).toLocaleTimeString(timeLocale, {
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                  hourCycle,
                })}
              </span>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
