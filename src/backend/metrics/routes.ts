/**
 * GET /metrics, in the Prometheus text format. Only on when a token or a list
 * of allowed addresses is set, and both are checked when both are.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import type { Express, NextFunction, Request, Response } from "express";
import { systemLogger } from "../logging/logger.js";
import { addressInList, cleanAddressEntry } from "../http/address-list.js";
import { getClientIp } from "../http/request-origin.js";
import { getLocalVersion } from "../utils/app-version.js";
import { resolveDatabaseDialect } from "../database/db/dialect.js";
import { slowQueryCount } from "../database/db/slow-queries.js";
import { readDiskSpace } from "../notify/disk-watch.js";
import { jobs } from "../jobs/jobs.js";
import { countedLines, family, metricsOn, observeRequest } from "./registry.js";

const MIN_TOKEN = 16;

export interface MetricsAccess {
  token: string | null;
  addresses: string[] | null;
}

/** Null when metrics are off, or set up in a way that would not protect them. */
export function metricsAccess(
  env: NodeJS.ProcessEnv = process.env,
): MetricsAccess | null {
  if (!metricsOn(env)) return null;
  const off = (why: string) => {
    systemLogger.warn(`/metrics stays off: ${why}`, {
      operation: "metrics_setup",
    });
    return null;
  };

  let token = env.METRICS_TOKEN?.trim() || null;
  const file = env.METRICS_TOKEN_FILE?.trim();
  if (file) {
    try {
      token = fs.readFileSync(file, "utf8").trim();
    } catch {
      return off("METRICS_TOKEN_FILE can't be read");
    }
  }
  if (token !== null && token.length < MIN_TOKEN) {
    return off(`the token is shorter than ${MIN_TOKEN} characters`);
  }

  const raw = env.METRICS_ALLOWED_ADDRESSES?.trim();
  let addresses: string[] | null = null;
  if (raw) {
    const entries = raw
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean);
    const clean = entries.map(cleanAddressEntry);
    if (!clean.length || clean.includes(null)) {
      return off("METRICS_ALLOWED_ADDRESSES is not a list of addresses");
    }
    addresses = clean as string[];
  }
  return { token, addresses };
}

const digest = (value: string) =>
  crypto.createHash("sha256").update(value).digest();

const LOOP_SAMPLE_MS = 20;

/** Each sample holds the wait until the next one, which is not delay. */
export function loopDelaySeconds(ns: number): number {
  return Number.isFinite(ns) ? Math.max(0, ns / 1e9 - LOOP_SAMPLE_MS / 1e3) : 0;
}

function loopDelay() {
  const delay = monitorEventLoopDelay({ resolution: LOOP_SAMPLE_MS });
  delay.enable();
  return () => {
    const seconds = loopDelaySeconds;
    const lines = [
      ...family(
        "nodejs_eventloop_lag_mean_seconds",
        "gauge",
        "Mean event loop delay since the last scrape.",
        [[{}, seconds(delay.mean)]],
      ),
      ...family(
        "nodejs_eventloop_lag_p99_seconds",
        "gauge",
        "99th percentile event loop delay since the last scrape.",
        [[{}, seconds(delay.percentile(99))]],
      ),
      ...family(
        "nodejs_eventloop_lag_max_seconds",
        "gauge",
        "Worst event loop delay since the last scrape.",
        [[{}, seconds(delay.max)]],
      ),
    ];
    delay.reset();
    return lines;
  };
}

async function renderMetrics(loopLines: string[] = []): Promise<string> {
  const memory = process.memoryUsage();
  const cpu = process.cpuUsage();
  const disk = await readDiskSpace();
  const gauge = (name: string, help: string, value: number) =>
    family(name, "gauge", help, [[{}, value]]);

  return [
    ...family("termix_build_info", "gauge", "The version running.", [
      [
        {
          version: getLocalVersion() ?? "unknown",
          database: resolveDatabaseDialect(),
        },
        1,
      ],
    ]),
    ...gauge(
      "process_start_time_seconds",
      "When the server started, as a Unix time.",
      Math.round(Date.now() / 1000 - process.uptime()),
    ),
    ...family("process_cpu_seconds_total", "counter", "CPU time used.", [
      [{}, (cpu.user + cpu.system) / 1e6],
    ]),
    ...gauge("process_resident_memory_bytes", "Memory held.", memory.rss),
    ...gauge("nodejs_heap_size_used_bytes", "Heap in use.", memory.heapUsed),
    ...gauge("nodejs_heap_size_total_bytes", "Heap held.", memory.heapTotal),
    ...gauge("nodejs_external_memory_bytes", "Buffers.", memory.external),
    ...loopLines,
    ...(disk
      ? [
          ...gauge(
            "termix_data_disk_free_bytes",
            "Free space where the data folder is.",
            disk.freeBytes,
          ),
          ...gauge(
            "termix_data_disk_size_bytes",
            "Size of that disk.",
            disk.totalBytes,
          ),
        ]
      : []),
    ...family(
      "termix_jobs",
      "gauge",
      "Jobs in the bottom bar, by state.",
      Object.entries(jobs.counts()).map(([state, count]) => [{ state }, count]),
    ),
    ...family(
      "termix_database_slow_queries_total",
      "counter",
      "Queries over DATABASE_SLOW_QUERY_MS.",
      [[{}, slowQueryCount()]],
    ),
    ...countedLines(),
    "",
  ].join("\n");
}

// Ids can sit in a mount path, and must not end up in a label.
const ID_SEGMENT = /^(?:\d+|[0-9a-f-]{16,}|(?=.*\d)[\w-]{20,})$/i;

function routeLabel(req: Request): string {
  const path = req.route?.path;
  if (path === undefined) return "unmatched";
  return `${req.baseUrl}${path === "/" && req.baseUrl ? "" : String(path)}`
    .split("/")
    .map((part) => (ID_SEGMENT.test(part) ? ":id" : part))
    .join("/")
    .slice(0, 120);
}

const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]);

/** Counts every answer. Does nothing while metrics are off. */
export function countRequests() {
  const on = metricsOn();
  return (req: Request, res: Response, next: NextFunction) => {
    if (!on) return next();
    const started = performance.now();
    res.once("close", () => {
      observeRequest(
        METHODS.has(req.method) ? req.method : "OTHER",
        routeLabel(req),
        res.statusCode,
        (performance.now() - started) / 1000,
      );
    });
    next();
  };
}

export function registerMetricsRoute(app: Express): void {
  const access = metricsAccess();
  const loopLines = access ? loopDelay() : () => [];

  /**
   * @openapi
   * /metrics:
   *   get:
   *     summary: Metrics for Prometheus
   *     description: Off unless METRICS_TOKEN or METRICS_ALLOWED_ADDRESSES is set. With a token, send it as a Bearer token. With an address list, only those addresses are answered. No host names, user names or ids.
   *     tags:
   *       - General
   *     responses:
   *       200:
   *         description: Metrics in the Prometheus text format.
   *         content:
   *           text/plain:
   *             schema:
   *               type: string
   *       401:
   *         description: The token is missing or wrong.
   *       403:
   *         description: This address may not read metrics.
   *       404:
   *         description: Metrics are off.
   */
  app.get("/metrics", async (req: Request, res: Response) => {
    if (!access) return res.status(404).json({ error: "Not found" });
    if (
      access.addresses &&
      !addressInList(getClientIp(req), access.addresses)
    ) {
      return res.status(403).json({ error: "This address is not allowed" });
    }
    if (access.token) {
      const sent = /^Bearer (.+)$/i.exec(req.headers.authorization ?? "")?.[1];
      if (
        !sent ||
        !crypto.timingSafeEqual(digest(sent), digest(access.token))
      ) {
        return res.status(401).json({ error: "A metrics token is needed" });
      }
    }
    try {
      res
        .type("text/plain; version=0.0.4; charset=utf-8")
        .send(await renderMetrics(loopLines()));
    } catch (error) {
      systemLogger.error("Failed to build the metrics", error, {
        operation: "metrics",
      });
      res.status(500).json({ error: "Failed to build the metrics" });
    }
  });
}
