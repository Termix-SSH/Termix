import type { HistoryPoint } from "@/features/host-metrics/cards/performance-history";
import { LineChart, type LineChartSeries } from "@/components/charts/LineChart";
import { Sparkline } from "@/components/charts";
import { useTranslation } from "@/app-api";
import type { ServerMetrics } from "../../../../types/host-metrics/metrics.js";
import { ChartPlaceholder } from "./ChartPlaceholder";
import { chartHeight } from "@/features/host-metrics/card-settings-context.js";
import { useCardSettings } from "@/features/host-metrics/card-settings-context.js";

import { kit } from "@/components/kit-looks";
import {
  formatPerformanceValue,
  usePerformanceHistory,
} from "@/features/host-metrics/cards/performance-history.js";
function DetailGrid({
  title,
  data,
  fields,
  semantics,
}: {
  /** Drawn as a section heading, only when a field has a value. */
  title?: string;
  data: object | undefined;
  fields: string[];
  semantics?: string;
}) {
  const { t } = useTranslation();
  const unavailable = t("hostMetrics.performance.unavailable");
  // Hide fields this OS/host does not report instead of showing "Unavailable".
  const shown = fields.filter((key) => {
    const v = (data as Record<string, unknown> | undefined)?.[key];
    return !(
      v == null ||
      (Array.isArray(v) && !v.length) ||
      (typeof v === "number" && !Number.isFinite(v))
    );
  });
  if (!shown.length) return null;
  if (title)
    return (
      <Section title={title}>
        <DetailGrid data={data} fields={fields} semantics={semantics} />
      </Section>
    );
  return (
    <dl className="grid min-w-0 grid-cols-2 gap-x-3 gap-y-2 text-small">
      {shown.map((key) => {
        const value = (data as Record<string, unknown> | undefined)?.[key];
        const label =
          key === "handles" && semantics === "linux"
            ? "linuxFileHandles"
            : key === "committedBytes" && semantics === "linux"
              ? "linuxCommitted"
              : key === "cachedBytes" && semantics === "linux"
                ? "linuxCached"
                : key === "cachedBytes" && semantics === "darwin"
                  ? "darwinCached"
                  : key;
        const text =
          typeof value === "boolean"
            ? t(`hostMetrics.performance.${value ? "yes" : "no"}`)
            : key === "virtualization" &&
                (value === "enabled" || value === "disabled")
              ? t(`hostMetrics.performance.${value}`)
              : formatPerformanceValue(key, value, unavailable);
        return (
          <div key={key} className="min-w-0">
            <dt className="text-fg-dim">
              {t(`hostMetrics.performance.${label}`)}
            </dt>
            <dd className="break-words font-mono wrap-anywhere">{text}</dd>
          </div>
        );
      })}
    </dl>
  );
}
function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className={`flex min-w-0 flex-col gap-2 pt-2 ${kit.lineTop}`}>
      <h2 className="text-small font-strong text-fg-dim">{title}</h2>
      {children}
    </section>
  );
}
function HistoryGraph({
  points,
  keys,
  labels,
  percent = false,
  compact = false,
  height = 72,
}: {
  points: HistoryPoint[];
  keys: string[];
  labels: string[];
  percent?: boolean;
  compact?: boolean;
  height?: number;
}) {
  const settings = useCardSettings();
  const smooth = keys.map((key) => points.map((p) => p.values[key] ?? null));
  const hasData = points.some((p) => keys.some((k) => p.values[k] != null));
  // Early on, hold the space; later a value the host never reports hides.
  if (!hasData && points.length < 2)
    return <ChartPlaceholder height={chartHeight(settings, height)} />;
  if (!hasData) return null;
  if (compact)
    return (
      <div role="group" aria-label={labels.join(" / ")} className="min-w-0">
        <Sparkline
          data={smooth[0] as Array<number | null>}
          domain={[0, 100]}
          height={chartHeight(settings, height)}
        />
      </div>
    );
  const series: LineChartSeries[] = keys.map((key, i) => ({
    key,
    label: labels[i],
    color: i % 2 ? "var(--tmx-link)" : "var(--tmx-accent)",
    data: smooth[i] as Array<number | null>,
  }));
  const max = percent
    ? 100
    : Math.max(1024, ...series.flatMap((s) => s.data.map((v) => v ?? 0)));
  return (
    <div role="group" aria-label={labels.join(" / ")} className="min-w-0">
      <LineChart
        series={series}
        timestamps={points.map((p) => p.ts)}
        domain={[0, max]}
        height={chartHeight(settings, height)}
        yFormatter={(v) =>
          percent
            ? `${v.toFixed(0)}%`
            : `${(v / 1024).toFixed(max < 10 * 1024 ? 1 : 0)} KiB/s`
        }
      />
    </div>
  );
}
export function CpuPerformance({
  metrics,
  hostId,
}: {
  metrics: ServerMetrics | null;
  hostId: number | null;
}) {
  const settings = useCardSettings(),
    { t } = useTranslation();
  const d = metrics?.cpu.details;
  const values: Record<string, number | null> = {};
  metrics?.cpu.perCore?.forEach(
    (v, i) => (values[metrics.cpu.coreIds?.[i] ?? String(i)] = v),
  );
  const points = usePerformanceHistory(hostId, values, metrics?.lastChecked);
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {settings.showHardware !== false && (
        <DetailGrid
          title={t("hostMetrics.performance.sectionHardware")}
          data={d}
          fields={[
            "model",
            "currentGHz",
            "baseGHz",
            "maxGHz",
            "sockets",
            "physicalCores",
            "logicalCores",
            "virtualization",
            "l1Bytes",
            "l2Bytes",
            "l3Bytes",
          ]}
        />
      )}
      {settings.showSystemCounts !== false && (
        <DetailGrid
          title={t("hostMetrics.performance.sectionCounters")}
          data={d}
          semantics={d?.semantics}
          fields={["processes", "threads", "handles", "uptimeSeconds"]}
        />
      )}
      {settings.showCoreGraphs === true &&
        settings.showCores !== false &&
        (Object.keys(values).length ? (
          <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,var(--tmx-menu)),1fr))] gap-2">
            {Object.keys(values).map((key) => (
              <div key={key} className="min-w-0">
                <div className="text-small text-fg-dim">
                  {t("hostMetrics.performance.logicalProcessor", { id: key })}
                </div>
                <HistoryGraph
                  points={points}
                  keys={[key]}
                  labels={[
                    t("hostMetrics.performance.logicalProcessor", { id: key }),
                  ]}
                  percent
                  compact
                  height={130}
                />
              </div>
            ))}
          </div>
        ) : null)}
    </div>
  );
}
/** Used, compressed and available as one bar. */
function MemoryComposition({
  total,
  available,
  compressedBytes,
}: {
  total: number | null;
  available: number | null | undefined;
  compressedBytes: number | null | undefined;
}) {
  const { t } = useTranslation();
  if (total == null || total <= 0 || available == null || available > total)
    return null;
  const used = total - available;
  const compressed =
    compressedBytes != null ? Math.min(used, compressedBytes) : null;
  const size = (bytes: number) =>
    formatPerformanceValue("availableBytes", bytes, "");
  return (
    <div className="flex flex-col gap-1">
      <div
        role="img"
        aria-label={t("hostMetrics.performance.compositionLabel", {
          used: size(used),
          available: size(available),
        })}
        className={`flex h-3 w-full overflow-hidden ${kit.hoverFill}`}
      >
        <div
          className={kit.accentFill}
          style={{ width: `${((used - (compressed ?? 0)) / total) * 100}%` }}
        />
        {compressed != null && (
          <div
            className={kit.warnFill}
            style={{ width: `${(compressed / total) * 100}%` }}
          />
        )}
      </div>
      <p className="text-small text-fg-dim">
        {t("hostMetrics.performance.compositionHint")}
      </p>
    </div>
  );
}
/** What only one family of systems reports. */
const MEMORY_EXTRAS: Record<string, string[]> = {
  linux: ["reclaimableSlabBytes", "unreclaimableSlabBytes"],
  darwin: ["wiredBytes"],
  freebsd: ["wiredBytes"],
};
export function MemoryPerformance({
  metrics,
}: {
  metrics: ServerMetrics | null;
}) {
  const details = metrics?.memory.details;
  const settings = useCardSettings(),
    { t } = useTranslation();
  const total =
    metrics?.memory.totalGiB != null
      ? metrics.memory.totalGiB * 1073741824
      : null;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {settings.showComposition !== false && (
        <>
          <MemoryComposition
            total={total}
            available={details?.availableBytes}
            compressedBytes={details?.compressedBytes}
          />
          <DetailGrid
            data={details}
            semantics={details?.semantics}
            fields={[
              "availableBytes",
              "compressedBytes",
              "committedBytes",
              "commitLimitBytes",
              "cachedBytes",
              "pagedPoolBytes",
              "nonpagedPoolBytes",
              ...(MEMORY_EXTRAS[details?.semantics ?? ""] ?? []),
            ]}
          />
        </>
      )}
      {settings.showHardware !== false && (
        <DetailGrid
          title={t("hostMetrics.performance.sectionHardware")}
          data={details}
          semantics={details?.semantics}
          fields={[
            "installedBytes",
            "memoryType",
            "speedMHz",
            "slotsUsed",
            "slotsTotal",
            "formFactor",
            "hardwareReservedBytes",
          ]}
        />
      )}
    </div>
  );
}
export function DiskPerformance({
  metrics,
  hostId,
}: {
  metrics: ServerMetrics | null;
  hostId: number | null;
}) {
  const settings = useCardSettings(),
    { t } = useTranslation();
  const disks = metrics?.disk.devices ?? [];
  const values: Record<string, number | null> = {};
  for (const d of disks)
    for (const k of ["activePercent", "readBps", "writeBps"] as const)
      values[`${d.id}:${k}`] = d[k];
  const points = usePerformanceHistory(hostId, values, metrics?.lastChecked);
  if (
    !disks.length ||
    (settings.showActivity === false && settings.showHardware === false)
  )
    return null;
  return (
    <section
      aria-label={t("hostMetrics.performance.physicalDisks")}
      className="flex min-w-0 flex-col gap-3"
    >
      <h2 className="text-small font-strong">
        {t("hostMetrics.performance.physicalDisks")}
      </h2>
      <p className="text-small text-fg-dim">
        {t("hostMetrics.performance.diskDistinction")}
      </p>
      {disks.map((d) => (
        <div
          key={d.id}
          className={`flex min-w-0 flex-col gap-2 pt-2 ${kit.lineTop}`}
        >
          <h3 className="break-words font-mono text-small">{d.id}</h3>
          {settings.showHardware !== false && (
            <DetailGrid
              data={d}
              fields={[
                "model",
                "media",
                "bus",
                "capacityBytes",
                "formattedBytes",
                "system",
                "pagefile",
              ]}
            />
          )}
          {settings.showActivity !== false && (
            <>
              <DetailGrid
                data={d}
                fields={["activePercent", "readBps", "writeBps", "latencyMs"]}
              />
              <HistoryGraph
                points={points}
                keys={[`${d.id}:activePercent`]}
                labels={[
                  `${d.id}: ${t("hostMetrics.performance.activePercent")}`,
                ]}
                percent
              />
              <HistoryGraph
                points={points}
                keys={[`${d.id}:readBps`, `${d.id}:writeBps`]}
                labels={[
                  `${d.id}: ${t("hostMetrics.performance.readBps")}`,
                  `${d.id}: ${t("hostMetrics.performance.writeBps")}`,
                ]}
              />
            </>
          )}
        </div>
      ))}
    </section>
  );
}
const isLoopback = (i: { name: string; details?: { type?: string | null } }) =>
  i.details?.type === "loopback" || /^lo\d*$|^Loopback/i.test(i.name);
export function NetworkPerformance({
  metrics,
  hostId,
}: {
  metrics: ServerMetrics | null;
  hostId: number | null;
}) {
  const settings = useCardSettings(),
    { t } = useTranslation();
  const interfaces = (metrics?.network?.interfaces ?? []).filter(
    (i) => settings.showLoopback === true || !isLoopback(i),
  );
  const values: Record<string, number | null> = {};
  for (const i of interfaces) {
    values[`${i.name}:rx`] = i.rxRateBps ?? null;
    values[`${i.name}:tx`] = i.txRateBps ?? null;
  }
  const points = usePerformanceHistory(hostId, values, metrics?.lastChecked);
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {interfaces.map((i) => (
        <section
          key={i.name}
          aria-label={`${i.name} ${t("hostMetrics.performance.adapterDetails")}`}
          className="flex min-w-0 flex-col gap-2"
        >
          <h2 className="break-words font-mono text-small">{i.name}</h2>
          {settings.showLink !== false && (
            <DetailGrid
              data={i.details}
              fields={["model", "type", "linkMbps", "duplex", "mac"]}
            />
          )}
          {settings.showAddresses !== false && (
            <DetailGrid data={i.details} fields={["ipv4", "ipv6", "dns"]} />
          )}
          {settings.showActivity !== false && (
            <HistoryGraph
              points={points}
              keys={[`${i.name}:rx`, `${i.name}:tx`]}
              labels={[
                `${i.name}: ${t("hostMetrics.performance.receive")}`,
                `${i.name}: ${t("hostMetrics.performance.send")}`,
              ]}
            />
          )}
        </section>
      ))}
    </div>
  );
}
