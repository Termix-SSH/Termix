import { useTranslation } from "react-i18next";
import { CpuIcon } from "@/components/icons";
import { NoticePanel } from "@/components/notice-panel";
import type { PluginProcessReport } from "@/api/plugins-api";
import { formatMb } from "./plugin-memory";

import { kit } from "@/components/kit-looks";
/** One line with the total, and a warning when the box is too small. */
export function PluginMemorySummary({
  report,
}: {
  report: PluginProcessReport | null;
}) {
  const { t } = useTranslation();
  if (!report) return null;
  const values = {
    total: formatMb(report.totalMb),
    limit: formatMb(report.limitMb),
    plugins: formatMb(report.pluginsMb),
    running: report.running,
  };
  return (
    <>
      <div
        className={`flex items-center gap-2 px-3 py-1 text-small text-fg-dim ${kit.lineBottom}`}
        data-testid="plugin-memory"
      >
        <CpuIcon className="size-icon" />
        <span className="tabular-nums">
          {/* A container's total is its cgroup's use, so the plugin RSS sum
              (shared pages counted in each) is labeled as separate. */}
          {t(
            report.totalSource === "cgroup"
              ? "plugins.manager.memory.summaryContainer"
              : "plugins.manager.memory.summary",
            values,
          )}
        </span>
      </div>
      {report.low && (
        <NoticePanel
          icon={CpuIcon}
          tone="warning"
          title={t("plugins.manager.memory.lowTitle")}
          className={kit.lineBottom}
        >
          {t("plugins.manager.memory.lowBody", values)}
        </NoticePanel>
      )}
    </>
  );
}

/** A plugin's memory for its row: MB while it runs, else why it is off. */
export function PluginMemoryCell({
  report,
  pluginId,
}: {
  report: PluginProcessReport | null;
  pluginId: string;
}) {
  const { t } = useTranslation();
  const entry = report?.plugins.find((p) => p.pluginId === pluginId);
  if (!entry) {
    return <span className="text-fg-dim">-</span>;
  }
  if (entry.state !== "ready" || entry.rssMb === null) {
    return (
      <span
        className="text-fg-dim"
        title={t("plugins.manager.memory.idleHint")}
      >
        {t("plugins.manager.memory.idle")}
      </span>
    );
  }
  return (
    <span
      className="tabular-nums text-fg-dim"
      title={
        entry.keepOnReason
          ? t("plugins.manager.memory.keptOn", { reason: entry.keepOnReason })
          : t("plugins.manager.memory.stopsWhenIdle")
      }
    >
      {formatMb(entry.rssMb)}
    </span>
  );
}
