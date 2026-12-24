import { useCardSettings } from "../card-settings";
import "@/i18n/parts/host-stats-notes";
import { updateText } from "@/hosts/update-text";
import { StatRow } from "@/components/charts";
import { Card } from "@/components/card";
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
    {
      label: t("hostsPage.updates"),
      value: updateText(t, metrics?.updates),
    },
    {
      label: t("hostStatsNotes.battery"),
      value:
        metrics?.battery &&
        (metrics.battery.charging
          ? t("hostStatsNotes.charging", { percent: metrics.battery.percent })
          : `${metrics.battery.percent}%`),
    },
  ].filter((r, i) => r.value && (settings.showDetails !== false || i < 2));

  return (
    <Card
      title={t("hostMetrics.systemInfo")}
      icon={<ServerIcon className="size-icon" />}
      maxBodyHeight={360}
    >
      {rows.length === 0 ? null : (
        <div className={`flex flex-col ${kit.linesBetween}`}>
          {rows.map(({ label, value }) => (
            <StatRow key={label} label={label} value={value} mono />
          ))}
        </div>
      )}
    </Card>
  );
}
