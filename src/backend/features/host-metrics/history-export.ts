/** CSV export of a host's history, and the same number for several hosts. */

import { once } from "node:events";
import type { Request, Response, Router } from "express";
import { netRate } from "../../../types/host-metrics/net-rate.js";
import {
  bucketize,
  COMPARE_RANGES,
  HISTORY_METRICS,
  isNetMetric,
  MAX_COMPARE_HOSTS,
  RANGE_BUCKETS,
  type CompareRange,
  type CompareResult,
  type HistoryMetric,
} from "../../../types/host-metrics/series.js";
import { csvLine, fileNamePart, isoWithOffset } from "../../utils/csv.js";
import { actorOr401 } from "../shared/requests.js";
import type { FeatureContext } from "../types.js";
import {
  type HostMetricsRepository,
  type MetricsHistoryRow,
} from "./repository.js";
import { formatSqlTimestamp } from "../../database/repositories/sql-timestamp.js";

const DAY_MS = 86_400_000;
/** An export reads this many stretches of time at most, so any range is cheap. */
const MAX_WINDOWS = 100;

const HEADERS: Record<HistoryMetric, string> = {
  cpu: "CPU (%)",
  memory: "Memory (%)",
  swap: "Swap (%)",
  disk: "Disk (%)",
  net_rx: "Network received (bytes/s)",
  net_tx: "Network sent (bytes/s)",
};

const COLUMN = {
  cpu: "cpuPercent",
  memory: "memPercent",
  swap: "swapPercent",
  disk: "diskPercent",
  net_rx: "netRxBytes",
  net_tx: "netTxBytes",
} as const;

const parseTime = (ts: string) => Date.parse(`${ts.replace(" ", "T")}Z`);

/** One metric of a row. Network needs the row before it to be a rate. */
function valueOf(
  metric: HistoryMetric,
  row: MetricsHistoryRow,
  previous: MetricsHistoryRow | null,
): number | null {
  const raw = row[COLUMN[metric]] ?? null;
  if (!isNetMetric(metric))
    return raw === null ? null : Math.round(raw * 10) / 10;
  if (!previous) return null;
  const rate = netRate(
    previous[COLUMN[metric]],
    raw,
    (parseTime(row.ts) - parseTime(previous.ts)) / 1000,
  );
  return rate === null ? null : Math.round(rate);
}

export function parseMetrics(value: unknown): HistoryMetric[] {
  const asked = String(value ?? "").split(",");
  const metrics = HISTORY_METRICS.filter((metric) => asked.includes(metric));
  return metrics.length ? metrics : [...HISTORY_METRICS];
}

/** The times asked for, or the last day. Null when they make no sense. */
export function parseSpan(
  query: Record<string, unknown>,
  now = Date.now(),
): { from: number; to: number } | null {
  if (query.from !== undefined || query.to !== undefined) {
    const from = Date.parse(String(query.from));
    const to = query.to === undefined ? now : Date.parse(String(query.to));
    return Number.isFinite(from) && Number.isFinite(to) && from < to
      ? { from, to }
      : null;
  }
  const days = Number(query.days ?? 1);
  return days > 0 && days <= 90 ? { from: now - days * DAY_MS, to: now } : null;
}

/**
 * The CSV, a stretch of time per chunk, so a long range never sits in memory
 * whole. Paging by time rather than by row count, because MySQL cannot sort by
 * its prefix index and would re-read the whole range for every page.
 */
export async function* csvPages(
  repository: Pick<HostMetricsRepository, "listSamples">,
  hostId: number,
  metrics: HistoryMetric[],
  span: { from: number; to: number },
  zone: string,
): AsyncGenerator<string> {
  yield csvLine(["time", ...metrics.map((metric) => HEADERS[metric])]);
  let previous: MetricsHistoryRow | null = null;
  const step = Math.max(
    DAY_MS,
    Math.ceil((span.to - span.from) / MAX_WINDOWS / 1000) * 1000,
  );
  for (let start = span.from; start <= span.to; start += step) {
    const rows = await repository.listSamples(
      hostId,
      formatSqlTimestamp(new Date(start)),
      // Stamps are whole seconds and both ends count.
      formatSqlTimestamp(new Date(Math.min(start + step - 1000, span.to))),
    );
    let chunk = "";
    for (const row of rows) {
      chunk += csvLine([
        isoWithOffset(parseTime(row.ts), zone),
        ...metrics.map((metric) => valueOf(metric, row, previous) ?? ""),
      ]);
      previous = row;
    }
    if (chunk) yield chunk;
  }
}

/** The usual time between samples, 0 when there are too few to tell. */
function usualStep(samples: Array<{ at: number }>): number {
  const steps = samples
    .slice(1)
    .map((sample, i) => sample.at - samples[i].at)
    .sort((a, b) => a - b);
  return steps.length < 2 ? 0 : steps[Math.floor(steps.length / 2)];
}

export async function compareHosts(
  repository: Pick<HostMetricsRepository, "listValues">,
  hostIds: number[],
  metric: HistoryMetric,
  range: CompareRange,
  now = Date.now(),
): Promise<CompareResult> {
  const { spanMs, bucketMs } = RANGE_BUCKETS[range];
  // Buckets start on round times, the same for every request.
  const end = Math.ceil(now / bucketMs) * bucketMs;
  const from = end - spanMs;
  const lines: Array<{
    hostId: number;
    samples: Array<{ at: number; value: number | null }>;
  }> = [];
  for (const hostId of hostIds) {
    const rows = await repository.listValues(
      hostId,
      COLUMN[metric],
      formatSqlTimestamp(new Date(from)),
      formatSqlTimestamp(new Date(end)),
    );
    let previous: { at: number; value: number | null } | null = null;
    const samples = rows.map((row) => {
      const at = parseTime(row.ts);
      const value = isNetMetric(metric)
        ? netRate(
            previous?.value,
            row.value,
            previous ? (at - previous.at) / 1000 : 0,
          )
        : row.value;
      previous = { at, value: row.value };
      return { at, value };
    });
    lines.push({ hostId, samples });
  }
  // A bucket narrower than a host's poll time would break its line into dots.
  const step = Math.max(0, ...lines.map((line) => usualStep(line.samples)));
  const width = Math.max(1, Math.ceil(step / bucketMs)) * bucketMs;
  const count = Math.ceil(spanMs / width);
  const start = end - count * width;
  return {
    ts: Array.from({ length: count }, (_, i) =>
      new Date(start + i * width).toISOString(),
    ),
    series: lines.map(({ hostId, samples }) => ({
      hostId,
      values: bucketize(samples, start, width, count),
    })),
  };
}

export function registerHistoryExportRoutes(
  router: Router,
  {
    ctx,
    repository,
    log,
  }: {
    ctx: FeatureContext;
    repository: HostMetricsRepository;
    log: { error(message: string, error: unknown): void };
  },
): void {
  const canSee = async (hostId: number) =>
    (await ctx.hosts.checkAccess(hostId, "connect")).hasAccess;

  /**
   * @openapi
   * /plugin-api/host-metrics/metrics/compare:
   *   get:
   *     summary: Get one metric of several hosts
   *     description: The same number for up to 8 hosts, averaged into time buckets so hosts with other poll times line up. Network numbers are bytes per second. Hosts the caller can't see are left out.
   *     tags:
   *       - Host Metrics
   *     parameters:
   *       - in: query
   *         name: hostIds
   *         required: true
   *         schema:
   *           type: string
   *         description: Comma separated ids, at most 8.
   *       - in: query
   *         name: metric
   *         schema:
   *           type: string
   *           enum: [cpu, memory, swap, disk, net_rx, net_tx]
   *       - in: query
   *         name: range
   *         schema:
   *           type: string
   *           enum: [1h, 6h, 24h, 7d]
   *     responses:
   *       200:
   *         description: The bucket times and one list of values per host.
   *       400:
   *         description: No host ids, or more than 8.
   */
  router.get("/metrics/compare", async (req: Request, res: Response) => {
    if (!actorOr401(ctx, res)) return;
    const ids = [
      ...new Set(
        String(req.query.hostIds ?? "")
          .split(",")
          .map(Number)
          .filter((id) => Number.isSafeInteger(id) && id > 0),
      ),
    ];
    if (!ids.length || ids.length > MAX_COMPARE_HOSTS) {
      return res
        .status(400)
        .json({ error: `Pick 1 to ${MAX_COMPARE_HOSTS} hosts` });
    }
    const metric = (HISTORY_METRICS as readonly string[]).includes(
      String(req.query.metric),
    )
      ? (req.query.metric as HistoryMetric)
      : "cpu";
    const range = (COMPARE_RANGES as readonly string[]).includes(
      String(req.query.range),
    )
      ? (req.query.range as CompareRange)
      : "24h";
    try {
      const allowed = await ctx.hosts.withAccess(ids);
      res.json(await compareHosts(repository, [...allowed], metric, range));
    } catch (error) {
      log.error("Failed to compare hosts", error);
      res.status(500).json({ error: "Failed to compare hosts" });
    }
  });

  /**
   * @openapi
   * /plugin-api/host-metrics/metrics/export/{id}:
   *   get:
   *     summary: Download a host's metrics history as CSV
   *     description: One row per stored sample with the time in ISO 8601 and its offset. Give from and to, or a number of days.
   *     tags:
   *       - Host Metrics
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *       - in: query
   *         name: metrics
   *         schema:
   *           type: string
   *         description: Comma separated, from cpu, memory, swap, disk, net_rx and net_tx. All when left out.
   *       - in: query
   *         name: days
   *         schema:
   *           type: number
   *       - in: query
   *         name: from
   *         schema:
   *           type: string
   *       - in: query
   *         name: to
   *         schema:
   *           type: string
   *       - in: query
   *         name: zone
   *         schema:
   *           type: string
   *         description: IANA time zone for the times, UTC when left out.
   *     responses:
   *       200:
   *         description: A CSV file.
   *       400:
   *         description: Invalid host id or times.
   *       403:
   *         description: No access to this host.
   */
  router.get("/metrics/export/:id", async (req: Request, res: Response) => {
    const hostId = Number(req.params.id);
    if (!Number.isSafeInteger(hostId) || hostId <= 0) {
      return res.status(400).json({ error: "Invalid host ID" });
    }
    if (!actorOr401(ctx, res)) return;
    try {
      if (!(await canSee(hostId))) {
        return res.status(403).json({ error: "No access to this host" });
      }
      const span = parseSpan(req.query);
      if (!span) return res.status(400).json({ error: "Invalid time range" });
      const host = await ctx.hosts.get(hostId);
      const gone = new AbortController();
      res.once("close", () => gone.abort());
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="termix-history-${fileNamePart(host?.name || String(hostId))}.csv"`,
      );
      for await (const chunk of csvPages(
        repository,
        hostId,
        parseMetrics(req.query.metrics),
        span,
        String(req.query.zone ?? "UTC"),
      )) {
        if (gone.signal.aborted) return;
        if (!res.write(chunk))
          await once(res, "drain", { signal: gone.signal });
      }
      res.end();
    } catch (error) {
      if (res.destroyed) return;
      log.error("Failed to export metrics history", error);
      if (res.headersSent) res.destroy();
      else res.status(500).json({ error: "Failed to export history" });
    }
  });
}
