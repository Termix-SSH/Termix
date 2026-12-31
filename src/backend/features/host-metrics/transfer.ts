import { actorOr401 } from "../shared/requests.js";
import type { Request, Response, Router } from "express";
import type { PluginHostSummary } from "../../plugins/sdk/backend.js";
import {
  deriveEnabledWidgets,
  sanitizeLayout,
} from "../../../types/host-metrics/host-metrics.js";
import {
  MAX_TEMPLATE_HOSTS,
  MAX_TEMPLATES,
  templateLayout,
} from "../../../types/host-metrics/layout-templates.js";
import {
  DEFAULT_HEALTH_INTERVAL,
  MAX_HEALTH_INTERVAL,
  MIN_HEALTH_INTERVAL,
  parseChecks,
} from "./managers/health.js";
import { type HealthHistoryRow, type MetricsHistoryRow } from "./repository.js";
import type { RouteDeps } from "./route-deps.js";
import { formatSqlTimestamp } from "../../database/repositories/sql-timestamp.js";

const EXPORT_SCHEMA = 1;
const MAX_HISTORY_ROWS = 50_000;
const MAX_HEALTH_ROWS = 5_000;

interface HostMatch {
  name: string | null;
  ip: string;
  port: number;
  username: string;
}

interface ExportHost {
  match: HostMatch;
  layout?: unknown;
  checks?: unknown[];
  intervalSeconds?: number;
  history?: { metrics?: unknown[]; health?: unknown[] };
}

interface ImportResult {
  imported: number;
  updated: number;
  skipped: number;
  failed: number;
  errors: string[];
}

const matchOf = (host: PluginHostSummary): HostMatch => ({
  name: host.name,
  ip: host.ip,
  port: host.port,
  username: host.username,
});

const sameAddress = (a: HostMatch, b: HostMatch) =>
  a.ip === b.ip && a.port === b.port && a.username === b.username;

const num = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

function parseTs(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const date = new Date(
    value.includes("T") ? value : `${value.replace(" ", "T")}Z`,
  );
  return Number.isNaN(date.getTime()) ? null : date;
}

function metricRow(raw: unknown): MetricsHistoryRow | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const ts = parseTs(row.ts);
  if (!ts) return null;
  return {
    ts: formatSqlTimestamp(ts),
    cpuPercent: num(row.cpuPercent),
    memPercent: num(row.memPercent),
    swapPercent: num(row.swapPercent),
    diskPercent: num(row.diskPercent),
    netRxBytes: num(row.netRxBytes),
    netTxBytes: num(row.netTxBytes),
  };
}

function healthRow(raw: unknown): HealthHistoryRow | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const ts = parseTs(row.ts);
  if (!ts || typeof row.checkId !== "string" || row.checkId.length > 128)
    return null;
  return {
    checkId: row.checkId,
    ts: formatSqlTimestamp(ts),
    ok: row.ok === true,
    latencyMs: num(row.latencyMs),
    detail: typeof row.detail === "string" ? row.detail.slice(0, 2000) : null,
  };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** One host of an import file, and where its counts go. */
interface HostImport {
  userId: string;
  hostId: number;
  raw: ExportHost;
  label: string;
  overwrite: boolean;
  result: ImportResult;
  fail: (message: string) => void;
}

async function importLayout(
  { ctx, repository }: RouteDeps,
  { userId, hostId, raw, label, overwrite, result, fail }: HostImport,
  isOwner: boolean,
): Promise<void> {
  const layout = templateLayout(raw.layout);
  const had = await repository.findLayout(userId, hostId);
  if (!layout) return fail(`Invalid layout for ${label}`);
  if (had && !overwrite) return;
  await repository.saveLayout(userId, hostId, JSON.stringify(layout));
  if (isOwner)
    await ctx.settings.setHost(
      hostId,
      "enabledWidgets",
      deriveEnabledWidgets(layout.slots),
    );
  if (had) result.updated++;
  else result.imported++;
}

async function importChecks(
  { repository }: RouteDeps,
  { userId, hostId, raw, label, overwrite, result, fail }: HostImport,
): Promise<void> {
  const list = raw.checks ?? [];
  const checks = parseChecks(JSON.stringify(list));
  const interval = Number(raw.intervalSeconds);
  const seconds =
    Number.isInteger(interval) &&
    interval >= MIN_HEALTH_INTERVAL &&
    interval <= MAX_HEALTH_INTERVAL
      ? interval
      : DEFAULT_HEALTH_INTERVAL;
  const had = await repository.findChecks(userId, hostId);
  if (checks.length !== list.length) return fail(`Invalid checks for ${label}`);
  if (had && !overwrite) return;
  await repository.saveChecks(userId, hostId, JSON.stringify(checks), seconds);
  if (had) result.updated++;
  else result.imported++;
}

async function importHistory(
  { ctx, repository }: RouteDeps,
  { userId, hostId, raw, result }: HostImport,
): Promise<void> {
  const metrics = (
    Array.isArray(raw.history?.metrics) ? raw.history.metrics : []
  )
    .slice(0, MAX_HISTORY_ROWS)
    .flatMap((r) => metricRow(r) ?? []);
  const health = (Array.isArray(raw.history?.health) ? raw.history.health : [])
    .slice(0, MAX_HEALTH_ROWS)
    .flatMap((r) => healthRow(r) ?? []);
  // Metric samples are shared by everyone who can see the host.
  if (metrics.length && (await ctx.hosts.checkAccess(hostId, "edit")).hasAccess)
    result.imported += await repository.importSamples(hostId, metrics);
  result.imported += await repository.importHealth(userId, hostId, health);
}

interface ExportOptions {
  from: Date;
  to: Date;
  withHistory: boolean;
  /** Only these hosts, or every host with something to export. */
  only: Set<number> | null;
}

/** What the export query asks for, or null when a date makes no sense. */
function exportOptions(
  q: Record<string, string | undefined>,
): ExportOptions | null {
  const to = q.to ? new Date(q.to) : new Date();
  const from = q.from
    ? new Date(q.from)
    : new Date(to.getTime() - 30 * 86_400_000);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return null;
  const only = q.hostIds
    ? new Set(
        q.hostIds
          .split(",")
          .map(Number)
          .filter((n) => Number.isInteger(n) && n > 0),
      )
    : null;
  return {
    from,
    to,
    only,
    withHistory: q.history === "1" || q.history === "true",
  };
}

/** A host's stored samples and health results in the range. */
async function exportHistory(
  { repository }: RouteDeps,
  userId: string,
  hostId: number,
  { from, to }: ExportOptions,
  budget: number,
) {
  const metrics =
    budget > 0
      ? await repository.listSamples(
          hostId,
          formatSqlTimestamp(from),
          formatSqlTimestamp(to),
          budget,
        )
      : [];
  const health = (await repository.listHealth(userId, hostId, MAX_HEALTH_ROWS))
    .filter((r) => {
      const t = parseTs(r.ts);
      return t && t >= from && t <= to;
    })
    .reverse();
  return { metrics, health };
}

/** The user's layouts, checks and history, host by host. */
async function exportHosts(
  deps: RouteDeps,
  userId: string,
  options: ExportOptions,
): Promise<ExportHost[]> {
  const { ctx, repository } = deps;
  const hosts = new Map<number, PluginHostSummary>();
  for (const host of await ctx.hosts.list()) hosts.set(host.id, host);
  const layouts = new Map(
    (await repository.listUserLayouts(userId)).map((r) => [r.hostId, r.layout]),
  );
  const checks = new Map(
    (await repository.listUserChecks(userId)).map((r) => [r.hostId, r]),
  );
  const ids = new Set<number>([...layouts.keys(), ...checks.keys()]);
  if (options.withHistory) for (const id of hosts.keys()) ids.add(id);

  const out: ExportHost[] = [];
  const visible = await ctx.hosts.withAccess(ids);
  let budget = MAX_HISTORY_ROWS;
  for (const hostId of [...ids].sort((a, b) => a - b)) {
    const host = hosts.get(hostId);
    if (!host || (options.only && !options.only.has(hostId))) continue;
    if (!visible.has(hostId)) continue;
    const entry: ExportHost = { match: matchOf(host) };
    const layout = layouts.get(hostId);
    if (layout) entry.layout = sanitizeLayout(safeJson(layout)) ?? undefined;
    const row = checks.get(hostId);
    if (row) {
      entry.checks = parseChecks(row.checks);
      entry.intervalSeconds = row.intervalSeconds || DEFAULT_HEALTH_INTERVAL;
    }
    if (options.withHistory) {
      const history = await exportHistory(
        deps,
        userId,
        hostId,
        options,
        budget,
      );
      budget -= history.metrics.length;
      if (history.metrics.length || history.health.length)
        entry.history = history;
    }
    if (entry.layout || entry.checks || entry.history) out.push(entry);
  }
  return out;
}

async function exportTemplates({ repository }: RouteDeps, userId: string) {
  return (await repository.listTemplates(userId)).flatMap((row) => {
    const layout = templateLayout(safeJson(row.layout));
    return layout ? [{ name: row.name, layout }] : [];
  });
}

interface ExportFile {
  hosts: ExportHost[];
  templates?: Array<{ name?: unknown; layout?: unknown }>;
}

function isExportFile(data: unknown): data is ExportFile {
  if (!data || typeof data !== "object") return false;
  const file = data as Record<string, unknown>;
  if (file.plugin !== "host-metrics" || file.schema !== EXPORT_SCHEMA)
    return false;
  if (!Array.isArray(file.hosts) || file.hosts.length > MAX_TEMPLATE_HOSTS)
    return false;
  if (file.templates === undefined) return true;
  return (
    Array.isArray(file.templates) && file.templates.length <= MAX_TEMPLATES
  );
}

interface ImportRun {
  userId: string;
  overwrite: boolean;
  withHistory: boolean;
  result: ImportResult;
  fail: (message: string) => void;
}

const isHostMatch = (m: HostMatch | undefined): m is HostMatch =>
  !!m &&
  typeof m.ip === "string" &&
  typeof m.username === "string" &&
  Number.isInteger(m.port);

/** Puts one host of the file onto the host here with the same address. */
async function importHost(
  deps: RouteDeps,
  run: ImportRun,
  local: PluginHostSummary[],
  raw: ExportHost,
): Promise<void> {
  const { ctx, log } = deps;
  const { userId, overwrite, result, fail } = run;
  const m = raw?.match;
  const label = m ? `${m.username ?? ""}@${m.ip ?? ""}:${m.port ?? ""}` : "?";
  if (!isHostMatch(m)) return fail(`Invalid host entry ${label}`);
  const candidates = local.filter((h) => sameAddress(matchOf(h), m));
  const host = candidates.find((h) => h.name === m.name) ?? candidates[0];
  const access = host && (await ctx.hosts.checkAccess(host.id, "connect"));
  if (!host || !access?.hasAccess) {
    result.skipped++;
    return;
  }
  const item: HostImport = {
    userId,
    hostId: host.id,
    raw,
    label,
    overwrite,
    result,
    fail,
  };
  try {
    if (raw.layout !== undefined)
      await importLayout(deps, item, access.isOwner);
    if (Array.isArray(raw.checks)) await importChecks(deps, item);
    if (run.withHistory && raw.history) await importHistory(deps, item);
  } catch (error) {
    log.error("Host Metrics import failed for a host", error, {
      operation: "import",
      hostId: host.id,
    });
    fail(`Could not import ${label}`);
  }
}

async function importTemplates(
  { repository }: RouteDeps,
  { userId, overwrite, result, fail }: ImportRun,
  templates: NonNullable<ExportFile["templates"]>,
): Promise<void> {
  const existing = new Map(
    (await repository.listTemplates(userId)).map((t) => [t.name, t.id]),
  );
  for (const item of templates) {
    const layout = templateLayout(item?.layout);
    const name = typeof item?.name === "string" ? item.name.trim() : "";
    if (!layout || !name || name.length > 100) {
      fail("Invalid template");
      continue;
    }
    const old = existing.get(name);
    if (old !== undefined && !overwrite) {
      result.skipped++;
      continue;
    }
    if (old !== undefined) await repository.deleteTemplate(userId, old);
    const row = await repository.createTemplate(userId, {
      name,
      layout: JSON.stringify(layout),
    });
    if (!row) fail(`Too many templates, skipped ${name}`);
    else {
      existing.set(name, row.id);
      result.imported++;
    }
  }
}

/** Export and import of the acting user's layouts, checks, templates and history. */
export function registerTransferRoutes(router: Router, deps: RouteDeps): void {
  const { ctx, log } = deps;

  /**
   * @openapi
   * /plugin-api/host-metrics/export:
   *   get:
   *     summary: Export layouts, health checks, templates and history
   *     description: Downloads the acting user's Host Metrics data as JSON. Hosts are matched on import by address, port and user, so the file moves between servers. Only hosts the caller can connect to are included.
   *     tags:
   *       - Host Metrics
   *     parameters:
   *       - in: query
   *         name: history
   *         schema:
   *           type: boolean
   *         description: Include metric samples and health results.
   *       - in: query
   *         name: from
   *         schema:
   *           type: string
   *         description: Start of the history range (ISO date). Defaults to 30 days before the end.
   *       - in: query
   *         name: to
   *         schema:
   *           type: string
   *         description: End of the history range (ISO date). Defaults to now.
   *       - in: query
   *         name: hostIds
   *         schema:
   *           type: string
   *         description: Comma separated host ids. Defaults to every host with data.
   *     responses:
   *       200:
   *         description: A JSON file.
   *       400:
   *         description: Invalid date range.
   */
  router.get("/export", async (req: Request, res: Response) => {
    const userId = actorOr401(ctx, res);
    if (!userId) return;
    try {
      const options = exportOptions(
        req.query as Record<string, string | undefined>,
      );
      if (!options)
        return res.status(400).json({ error: "Invalid from/to date format" });
      const hosts = await exportHosts(deps, userId, options);
      const templates = await exportTemplates(deps, userId);
      await ctx.audit.record({
        action: "export_host_metrics",
        resourceType: "host-metrics",
        details: JSON.stringify({
          hosts: hosts.length,
          templates: templates.length,
          history: options.withHistory,
        }),
        success: true,
        request: req,
      });
      const name = `host-metrics-${new Date().toISOString().slice(0, 10)}.json`;
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
      res.send(
        JSON.stringify({
          plugin: "host-metrics",
          schema: EXPORT_SCHEMA,
          exportedAt: new Date().toISOString(),
          hosts,
          templates,
        }),
      );
    } catch (error) {
      log.error("Host Metrics export failed", error, { operation: "export" });
      res.status(500).json({ error: "Export failed" });
    }
  });

  /**
   * @openapi
   * /plugin-api/host-metrics/import:
   *   post:
   *     summary: Import layouts, health checks, templates and history
   *     description: Reads a file made by the export route. Each host is matched by address, port and user among the hosts the caller can connect to; others are skipped. Existing layouts, checks and templates are kept unless overwrite is true. History rows already stored are never duplicated.
   *     tags:
   *       - Host Metrics
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [data]
   *             properties:
   *               data:
   *                 type: object
   *                 description: The exported file.
   *               overwrite:
   *                 type: boolean
   *               history:
   *                 type: boolean
   *                 description: Also import history rows. Defaults to true.
   *     responses:
   *       200:
   *         description: Counts of imported, updated, skipped and failed items.
   *       400:
   *         description: Not a Host Metrics export, or too large.
   */
  router.post("/import", async (req: Request, res: Response) => {
    const userId = actorOr401(ctx, res);
    if (!userId) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const data = body.data;
    if (!isExportFile(data))
      return res.status(400).json({ error: "Not a valid Host Metrics export" });

    const result: ImportResult = {
      imported: 0,
      updated: 0,
      skipped: 0,
      failed: 0,
      errors: [],
    };
    const run: ImportRun = {
      userId,
      overwrite: body.overwrite === true,
      withHistory: body.history !== false,
      result,
      fail: (message) => {
        result.failed++;
        if (result.errors.length < 50) result.errors.push(message);
      },
    };
    try {
      const local = await ctx.hosts.list();
      for (const raw of data.hosts) await importHost(deps, run, local, raw);
      await importTemplates(deps, run, data.templates ?? []);
      await ctx.audit.record({
        action: "import_host_metrics",
        resourceType: "host-metrics",
        details: JSON.stringify({ ...result, errors: result.errors.length }),
        success: result.failed === 0,
        request: req,
      });
      res.json(result);
    } catch (error) {
      log.error("Host Metrics import failed", error, { operation: "import" });
      res.status(500).json({ error: "Import failed" });
    }
  });
}
