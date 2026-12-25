import { useTranslation } from "react-i18next";
import type { PluginProcessReport } from "@/api/plugins-api";
import { CpuIcon } from "@/components/icons";
import { Notice } from "./plugin-list";
import { formatMb } from "./plugin-memory";

function valuesOf(report: PluginProcessReport) {
  return {
    total: formatMb(report.totalMb),
    limit: formatMb(report.limitMb),
    plugins: formatMb(report.pluginsMb),
    running: report.running,
  };
}

/** The total in the action row, on wide windows. The tooltip has the rest. */
export function PluginMemoryTotal({
  report,
}: {
  report: PluginProcessReport | null;
}) {
  const { t } = useTranslation();
  if (!report) return null;
  const values = valuesOf(report);
  return (
    <span
      data-testid="plugin-memory"
      className="hidden shrink-0 items-center gap-1 text-small text-fg-dim tabular-nums xl:inline-flex"
      // A container's total is its cgroup's use, so the plugin RSS sum
      // (shared pages counted in each) is labeled as separate.
      title={t(
        report.totalSource === "cgroup"
          ? "plugins.manager.memory.summaryContainer"
          : "plugins.manager.memory.summary",
        values,
      )}
    >
      <CpuIcon className="size-icon" />
      {t("plugins.manager.memory.total", values)}
    </span>
  );
}

/** Warns when the server is too small for what it runs. */
export function PluginMemoryLow({
  report,
}: {
  report: PluginProcessReport | null;
}) {
  const { t } = useTranslation();
  if (!report?.low) return null;
  return (
    <Notice>{t("plugins.manager.memory.lowBody", valuesOf(report))}</Notice>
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
