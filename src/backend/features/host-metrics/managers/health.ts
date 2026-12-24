import { execCommand } from "../../../hosts/commands.js";
import { isValidPort } from "./validation.js";
import type { Router } from "express";
import type { Client } from "ssh2";
import { managerHandler, ManagerInputError } from "./route-helpers.js";
import type { HealthCheckEvent, ManagerRoutesDeps } from "./types.js";
import type { HealthHistoryRow, HostMetricsRepository } from "../repository.js";
import { shellQuote } from "../../../../types/shell-quote.js";

export interface HealthCheck {
  id: string;
  name: string;
  type: "tcp" | "http" | "script" | "disk";
  /** disk: the path whose filesystem is checked. */
  target: string;
  port?: number;
  path?: string;
  /** script: the command the host runs. */
  command?: string;
  /**
   * script: status passes on exit code 0, number reads the last number it
   * prints and compares it with warn and crit, text shows what it prints.
   * disk: whether space or inodes are compared with warn and crit, in percent.
   */
  kind?: "status" | "number" | "text" | "space" | "inodes";
  unit?: string;
  warn?: number | null;
  crit?: number | null;
  /** number: a value under the limits is the bad side (free space). */
  below?: boolean;
  /** Show the latest result in the dashboard's host row and badge. */
  dashboard?: boolean;
}

export type HealthLevel = "ok" | "warn" | "crit";

export interface HealthResult {
  checkId: string;
  ok: boolean;
  latencyMs: number | null;
  detail: string;
  /** script number: the value read from the output. */
  value?: number | null;
  level?: HealthLevel;
}

const TARGET_RE = /^[A-Za-z0-9.\-_:]+$/;
const PATH_RE = /^\/[A-Za-z0-9._~!$&'()*+,;=:@/%-]*$/;

const MAX_CHECKS = 100;
const MAX_COMMAND_LENGTH = 2000;
const MAX_OUTPUT = 4096;
const SCRIPT_TIMEOUT_MS = 15000;

function isOptionalNumber(value: unknown): boolean {
  return value === undefined || value === null || Number.isFinite(value);
}

function isValidScriptCheck(o: Record<string, unknown>): boolean {
  if (typeof o.name !== "string" || !o.name.trim()) return false;
  if (
    typeof o.command !== "string" ||
    !o.command.trim() ||
    o.command.length > MAX_COMMAND_LENGTH ||
    o.command.includes("\0")
  ) {
    return false;
  }
  if (o.kind !== "status" && o.kind !== "number" && o.kind !== "text") {
    return false;
  }
  if (
    o.unit !== undefined &&
    (typeof o.unit !== "string" || o.unit.length > 16)
  )
    return false;
  if (o.below !== undefined && typeof o.below !== "boolean") return false;
  return isOptionalNumber(o.warn) && isOptionalNumber(o.crit);
}

function isValidDiskCheck(o: Record<string, unknown>): boolean {
  if (typeof o.target !== "string" || !/^\/[^\0\n]{0,1000}$/.test(o.target))
    return false;
  if (o.kind !== "space" && o.kind !== "inodes") return false;
  return isOptionalNumber(o.warn) && isOptionalNumber(o.crit);
}

function isValidHealthCheck(c: unknown): c is HealthCheck {
  if (!c || typeof c !== "object") return false;
  const o = c as Record<string, unknown>;
  if (typeof o.id !== "string" || !o.id) return false;
  if (typeof o.name !== "string") return false;
  if (o.dashboard !== undefined && typeof o.dashboard !== "boolean")
    return false;
  if (o.type === "script") return isValidScriptCheck(o);
  if (o.type === "disk") return isValidDiskCheck(o);
  if (o.type !== "tcp" && o.type !== "http") return false;
  if (typeof o.target !== "string" || !TARGET_RE.test(o.target)) return false;
  if (o.type === "tcp" && !isValidPort(o.port)) return false;
  if (
    o.path !== undefined &&
    (typeof o.path !== "string" || !PATH_RE.test(o.path))
  )
    return false;
  return true;
}

// bash /dev/tcp where there is one. macOS has no timeout command and FreeBSD
// no bash, so they use nc. Where date has no milliseconds no time is printed.
// One line, since the login shell of a BSD firewall is csh.
const TCP_CHECK = [
  "a=$(date +%s%3N 2>/dev/null)",
  'if [ "$(uname -s)" = Darwin ]; then nc -z -G 3 -w 3 "$1" "$2" >/dev/null 2>&1',
  'elif command -v bash >/dev/null 2>&1 && command -v timeout >/dev/null 2>&1; then timeout 3 bash -c "</dev/tcp/\\$0/\\$1" "$1" "$2" 2>/dev/null',
  'else nc -z -w 3 "$1" "$2" >/dev/null 2>&1; fi',
  "r=$?",
  "b=$(date +%s%3N 2>/dev/null)",
  'case "$a$b" in *N*) d= ;; *) d=$((b - a)) ;; esac',
  'if [ "$r" = 0 ]; then echo "ok $d"; else echo "fail $d"; fi',
].join("; ");

/** Build a command that runs the check from the host and prints "ok latency". */
export function buildHealthCheckCommand(check: HealthCheck): string {
  if (check.type === "tcp") {
    return `sh -c ${shellQuote(TCP_CHECK)} sh ${shellQuote(check.target)} ${Number(check.port)}`;
  }
  if (check.type === "disk") {
    return `env LC_ALL=C df -P${check.kind === "inodes" ? "i" : ""} -- ${shellQuote(check.target)}`;
  }
  // http
  const scheme = check.target.includes("://") ? "" : "http://";
  const url = shellQuote(`${scheme}${check.target}${check.path ?? ""}`);
  return `curl -s -o /dev/null -m 5 -w '%{http_code} %{time_total}' ${url} || echo '000 0'`;
}

/** How far a number is past its limits. */
export function numberLevel(value: number, check: HealthCheck): HealthLevel {
  const past = (limit: number | null | undefined) =>
    typeof limit === "number" &&
    (check.below ? value <= limit : value >= limit);
  if (past(check.crit)) return "crit";
  if (past(check.warn)) return "warn";
  return "ok";
}

function firstLine(text: string): string {
  return (
    text
      .trim()
      .split("\n")
      .find((line) => line.trim())
      ?.trim()
      .slice(0, 200) ?? ""
  );
}

/** The result of a script check from what its command printed. */
export function parseScriptResult(
  check: HealthCheck,
  output: { stdout: string; stderr: string; code: number | null },
): HealthResult {
  const stdout = output.stdout.slice(0, MAX_OUTPUT);
  const exitOk = output.code === 0 || output.code === null;
  if (check.kind === "number") {
    const lines = stdout
      .trim()
      .split("\n")
      .filter((l) => l.trim());
    const match = /-?\d+(?:\.\d+)?/.exec(lines[lines.length - 1] ?? "");
    if (!match) {
      return {
        checkId: check.id,
        ok: false,
        latencyMs: null,
        detail: firstLine(output.stderr) || "no number in output",
        value: null,
        level: "crit",
      };
    }
    const value = Number(match[0]);
    const level = numberLevel(value, check);
    return {
      checkId: check.id,
      ok: level !== "crit",
      latencyMs: null,
      detail: `${value}${check.unit ?? ""}`,
      value,
      level,
    };
  }
  const detail = firstLine(stdout) || firstLine(output.stderr);
  return {
    checkId: check.id,
    ok: exitOk,
    latencyMs: null,
    detail: detail || (exitOk ? "ok" : `exit ${output.code}`),
    level: exitOk ? "ok" : "crit",
  };
}

/** The result of a disk check from what df printed. */
export function parseDiskResult(
  check: HealthCheck,
  output: { stdout: string; stderr: string },
): HealthResult {
  const line = output.stdout.trim().split("\n")[1] ?? "";
  const base = { checkId: check.id, latencyMs: null };
  // macOS prints both, the inodes last.
  const used = /\s(\d+)%\s+\//.exec(line);
  if (used) {
    const value = Number(used[1]);
    const level = numberLevel(value, { ...check, below: false });
    return { ...base, ok: level !== "crit", detail: `${value}%`, value, level };
  }
  // btrfs and others make inodes as they need them.
  if (check.kind === "inodes" && /\s-\s+\//.test(line))
    return { ...base, ok: true, detail: "no inode limit", level: "ok" };
  return {
    ...base,
    ok: false,
    detail: firstLine(output.stderr) || "no answer from df",
    level: "crit",
  };
}

export function parseHealthResult(
  check: HealthCheck,
  output: string,
): HealthResult {
  const line = output.trim().split("\n").pop() ?? "";
  if (check.type === "tcp") {
    const [status, ms] = line.split(/\s+/);
    return {
      checkId: check.id,
      ok: status === "ok",
      latencyMs: Number(ms) || null,
      detail: status === "ok" ? "open" : "closed/timeout",
    };
  }
  const m = line.match(/^(\d{3})\s+([\d.]+)/);
  if (!m)
    return { checkId: check.id, ok: false, latencyMs: null, detail: line };
  const code = Number(m[1]);
  return {
    checkId: check.id,
    ok: code >= 200 && code < 400,
    latencyMs: Math.round(Number(m[2]) * 1000),
    detail: `HTTP ${code}`,
  };
}

export async function runChecks(
  client: Client,
  checks: HealthCheck[],
): Promise<HealthResult[]> {
  return Promise.all(
    checks.map(async (check) => {
      if (check.type === "script") {
        try {
          return parseScriptResult(
            check,
            await execCommand(client, check.command ?? "", SCRIPT_TIMEOUT_MS),
          );
        } catch (error) {
          return {
            checkId: check.id,
            ok: false,
            latencyMs: null,
            detail: error instanceof Error ? error.message : "error",
            level: "crit" as const,
          };
        }
      }
      try {
        const output = await execCommand(
          client,
          buildHealthCheckCommand(check),
          8000,
        );
        return check.type === "disk"
          ? parseDiskResult(check, output)
          : parseHealthResult(check, output.stdout);
      } catch {
        return {
          checkId: check.id,
          ok: false,
          latencyMs: null,
          detail: "error",
        };
      }
    }),
  );
}

/** The level of a stored result. Number checks are read again with the current limits. */
export function storedLevel(
  check: HealthCheck,
  row: { ok: boolean; detail: string | null },
): HealthLevel {
  if (
    (check.type === "script" && check.kind === "number") ||
    (check.type === "disk" && row.detail?.endsWith("%"))
  ) {
    const match = /^-?\d+(?:\.\d+)?/.exec(row.detail ?? "");
    return match ? numberLevel(Number(match[0]), check) : "crit";
  }
  return row.ok ? "ok" : "crit";
}

interface DashboardHealthCheck {
  id: string;
  name: string;
  level: HealthLevel;
  detail: string | null;
  ts: string;
}

export interface DashboardHealth {
  hostId: number;
  level: HealthLevel;
  checks: DashboardHealthCheck[];
}

const LEVEL_RANK: Record<HealthLevel, number> = { ok: 0, warn: 1, crit: 2 };

/** The latest stored result of each dashboard check on one host. */
export function dashboardHealth(
  hostId: number,
  checks: HealthCheck[],
  history: HealthHistoryRow[],
): DashboardHealth | null {
  const latest = new Map<string, HealthHistoryRow>();
  for (const row of history) {
    if (!latest.has(row.checkId)) latest.set(row.checkId, row);
  }
  const shown: DashboardHealthCheck[] = [];
  for (const check of checks) {
    const row = latest.get(check.id);
    if (!check.dashboard || !row) continue;
    shown.push({
      id: check.id,
      name: check.name,
      level: storedLevel(check, row),
      detail: row.detail,
      ts: row.ts,
    });
  }
  if (!shown.length) return null;
  const level = shown.reduce<HealthLevel>(
    (worst, check) =>
      LEVEL_RANK[check.level] > LEVEL_RANK[worst] ? check.level : worst,
    "ok",
  );
  return { hostId, level, checks: shown };
}

const HISTORY_KEEP = 500;

/** Saved interval bounds, in seconds. The scheduler never runs faster than the minimum. */
export const MIN_HEALTH_INTERVAL = 30;
export const MAX_HEALTH_INTERVAL = 86400;
export const DEFAULT_HEALTH_INTERVAL = 300;

/** The valid checks in a saved JSON array. */
export function parseChecks(json: string | null | undefined): HealthCheck[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed)
      ? parsed.filter(isValidHealthCheck).slice(0, MAX_CHECKS)
      : [];
  } catch {
    return [];
  }
}

async function loadChecks(
  repository: HostMetricsRepository,
  userId: string,
  hostId: number,
): Promise<{ checks: HealthCheck[]; intervalSeconds: number }> {
  const row = await repository.findChecks(userId, hostId);
  return {
    checks: parseChecks(row?.checks),
    intervalSeconds: row?.intervalSeconds || DEFAULT_HEALTH_INTERVAL,
  };
}

/** A check that went from passing to failing, or back. */
export interface HealthChange {
  userId: string;
  hostId: number;
  check: HealthCheck;
  result: HealthResult;
}

/** Stores results, emits the health check event and reports flips. */
export type HealthRecorder = (
  userId: string,
  hostId: number,
  checks: HealthCheck[],
  results: HealthResult[],
) => Promise<void>;

export function createHealthRecorder(deps: {
  repository: HostMetricsRepository;
  onHealthCheck: (event: HealthCheckEvent) => void;
  onChange?: (change: HealthChange) => Promise<void>;
}): HealthRecorder {
  const { repository } = deps;
  return async (userId, hostId, checks, results) => {
    if (!results.length) return;
    const previous = new Map<string, boolean>();
    if (deps.onChange) {
      for (const row of await repository.listHealth(userId, hostId, 200)) {
        if (!previous.has(row.checkId)) previous.set(row.checkId, row.ok);
      }
    }
    await repository.recordHealth(
      userId,
      hostId,
      results.map(({ checkId, ok, latencyMs, detail }) => ({
        checkId,
        ok,
        latencyMs,
        detail,
      })),
      HISTORY_KEEP,
    );
    for (const result of results) {
      deps.onHealthCheck({
        hostId,
        userId,
        checkId: result.checkId,
        ok: result.ok,
        detail: result.detail ?? undefined,
      });
      const before = previous.get(result.checkId);
      const check = checks.find((c) => c.id === result.checkId);
      if (
        deps.onChange &&
        check &&
        before !== undefined &&
        before !== result.ok
      ) {
        await deps.onChange({ userId, hostId, check, result });
      }
    }
  };
}

export function registerHealthRoutes(
  app: Router,
  deps: ManagerRoutesDeps,
): void {
  const { validateHostId, repository, recordHealth } = deps;

  /**
   * @openapi
   * /plugin-api/host-metrics/host-metrics/managers/health/{id}:
   *   get:
   *     summary: Get the host's health checks and their last results
   *     tags: [Host Metrics]
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema: { type: integer }
   *     responses:
   *       200: { description: The configured checks, their interval and results. }
   *       400: { description: Invalid input. }
   *       403: { description: No access to the host, or elevation denied. }
   *       500: { description: The command failed on the host. }
   */
  app.get(
    "/host-metrics/managers/health/:id",
    validateHostId,
    managerHandler(deps, "connect", "health_get", async (client, host) => {
      const userId = host.actorId;
      const { checks, intervalSeconds } = await loadChecks(
        repository,
        userId,
        host.id,
      );
      const results = checks.length ? await runChecks(client, checks) : [];
      await recordHealth(userId, host.id, checks, results);
      const history = await repository.listHealth(userId, host.id, 200);
      return { checks, intervalSeconds, results, history };
    }),
  );

  /**
   * @openapi
   * /plugin-api/host-metrics/host-metrics/managers/health/{id}/config:
   *   post:
   *     summary: Save the host's health checks
   *     tags: [Host Metrics]
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema: { type: integer }
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [checks]
   *             properties:
   *               checks: { type: array, items: { type: object, properties: { id: { type: string }, name: { type: string }, type: { type: string }, target: { type: string }, port: { type: integer }, path: { type: string }, command: { type: string }, kind: { type: string }, unit: { type: string }, warn: { type: number }, crit: { type: number }, below: { type: boolean }, dashboard: { type: boolean } } } }
   *               intervalSeconds: { type: integer }
   *     responses:
   *       200: { description: The saved checks. }
   *       400: { description: Invalid input. }
   *       403: { description: No access to the host, or elevation denied. }
   *       500: { description: The command failed on the host. }
   */
  app.post(
    "/host-metrics/managers/health/:id/config",
    validateHostId,
    managerHandler(
      deps,
      "connect",
      "health_config",
      async (_client, host, req) => {
        const userId = host.actorId;
        const { checks, intervalSeconds } = req.body as {
          checks?: unknown;
          intervalSeconds?: number;
        };
        if (
          !Array.isArray(checks) ||
          checks.length > MAX_CHECKS ||
          !checks.every(isValidHealthCheck)
        ) {
          throw new ManagerInputError("Invalid checks");
        }
        const interval =
          typeof intervalSeconds === "number" &&
          intervalSeconds >= MIN_HEALTH_INTERVAL &&
          intervalSeconds <= MAX_HEALTH_INTERVAL
            ? Math.round(intervalSeconds)
            : DEFAULT_HEALTH_INTERVAL;
        await repository.saveChecks(
          userId,
          host.id,
          JSON.stringify(checks),
          interval,
        );
        return { success: true };
      },
    ),
  );

  /**
   * @openapi
   * /plugin-api/host-metrics/host-metrics/managers/health/{id}/run:
   *   post:
   *     summary: Run the host's health checks now
   *     tags: [Host Metrics]
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema: { type: integer }
   *     responses:
   *       200: { description: The result of each check. }
   *       400: { description: Invalid input. }
   *       403: { description: No access to the host, or elevation denied. }
   *       500: { description: The command failed on the host. }
   */
  app.post(
    "/host-metrics/managers/health/:id/run",
    validateHostId,
    managerHandler(deps, "connect", "health_run", async (client, host) => {
      const { checks } = await loadChecks(repository, host.actorId, host.id);
      const results = await runChecks(client, checks);
      await recordHealth(host.actorId, host.id, checks, results);
      return { results };
    }),
  );
}
