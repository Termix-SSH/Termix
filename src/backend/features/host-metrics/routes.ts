import { actorOr401 } from "../shared/requests.js";
import {
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
  type Router,
} from "express";
import type { PluginHostShareLevel } from "../../plugins/sdk/backend.js";
import {
  defaultLayoutFromWidgets,
  deriveEnabledWidgets,
  sanitizeLayout,
} from "../../../types/host-metrics/host-metrics.js";
import { newSessionId, supportsMetrics } from "./helpers.js";
import {
  startInteractive,
  submitTotp,
  type InteractiveDeps,
} from "./interactive.js";
import { type FeatureLogger } from "../shared/logger.js";
import { registerManagerRoutes } from "./managers/index.js";
import type { RunOnHost } from "./managers/types.js";
import { registerOperations } from "./operations.js";
import {
  AccessDeniedError,
  editAccessDenied,
} from "./managers/route-helpers.js";
import {
  dashboardHealth,
  parseChecks,
  type DashboardHealth,
  type HealthRecorder,
} from "./managers/health.js";
import type { MetricsPoller } from "./poller.js";
import { sqlTimestamp, type HostMetricsRepository } from "./repository.js";
import { sessionKey, type MetricsSessions } from "./sessions.js";
import { MANAGER_CONNECTION, sudoPasswordOf } from "./helpers.js";
import { registerLayoutTemplateRoutes } from "./layout-templates.js";
import { registerHistoryExportRoutes } from "./history-export.js";
import { registerTransferRoutes } from "./transfer.js";
import type { MetricsNeeds } from "./widgets/facts.js";
import type { SavedUpdates } from "./widgets/updates.js";
import type { FeatureContext } from "../types.js";
import { getErrorMessage } from "../../utils/error-message.js";

export interface RouteDeps {
  ctx: FeatureContext;
  log: FeatureLogger;
  poller: MetricsPoller;
  sessions: MetricsSessions;
  repository: HostMetricsRepository;
  updates: SavedUpdates;
  recordHealth: HealthRecorder;
}

const RANGE_OFFSETS: Record<string, number> = {
  "1h": 60 * 60 * 1000,
  "6h": 6 * 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
};

function validateHostId(req: Request, res: Response, next: NextFunction) {
  const id = Number(req.params.id);
  if (!id || !Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: "Invalid host ID" });
  }
  next();
}

/** The cards a viewer says it shows. Undefined when it does not say. */
function readNeeds(body: unknown): MetricsNeeds | undefined {
  const needs = (body as { needs?: unknown } | undefined)?.needs;
  if (!Array.isArray(needs) || needs.length > 100) return undefined;
  const ids = new Set(needs.filter((id) => typeof id === "string"));
  // The System card has a line for them.
  if (ids.has("system")) ids.add("updates");
  return ids;
}

/** Everything under /plugin-api/host-metrics. Core authenticates first. */
export function registerRoutes(router: Router, deps: RouteDeps): void {
  const { ctx, log, poller, sessions, repository, updates } = deps;

  router.use(ctx.rbac.require("use") as unknown as RequestHandler);
  router.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  const canConnect = async (hostId: number) =>
    (await ctx.hosts.checkAccess(hostId, "connect")).hasAccess;

  const interactive = (req: Request): InteractiveDeps => ({
    ssh: ctx.ssh,
    sessions,
    log,
    registerViewer: (hostId, sessionId, userId) =>
      poller.registerViewer(hostId, sessionId, userId, readNeeds(req.body)),
    sessionConnected: (hostId) => poller.sessionConnected(hostId),
  });

  /**
   * @openapi
   * /plugin-api/host-metrics/metrics/summary:
   *   get:
   *     summary: Latest CPU, memory and disk for every host
   *     description: The newest sample already collected for each host the caller can connect to. It never starts collection, so hosts nobody looked at lately are missing. Feeds the dashboard card.
   *     tags:
   *       - Host Metrics
   *     responses:
   *       200:
   *         description: One entry per host with a recent sample.
   */
  router.get("/metrics/summary", async (_req, res) => {
    if (!actorOr401(ctx, res)) return;
    const out: Array<{
      hostId: number;
      cpu: number | null;
      memory: number | null;
      disk: number | null;
      lastChecked: string;
    }> = [];
    const samples = poller.latestSamples();
    const visible = await ctx.hosts.withAccess(samples.map((s) => s.hostId));
    for (const sample of samples) {
      if (!visible.has(sample.hostId)) continue;
      out.push({
        hostId: sample.hostId,
        cpu: sample.data.cpu?.percent ?? null,
        memory: sample.data.memory?.percent ?? null,
        disk: sample.data.disk?.percent ?? null,
        lastChecked: new Date(sample.timestamp).toISOString(),
      });
    }
    res.json(out);
  });

  // before /metrics/:id, which would take "compare" as a host
  registerHistoryExportRoutes(router, { ctx, repository, log });

  /**
   * @openapi
   * /plugin-api/host-metrics/updates/summary:
   *   get:
   *     summary: Waiting updates and needed restarts for every host
   *     description: The last update check of each host the caller can connect to. A host is checked every few hours while something shows its metrics, and its package lists are never refreshed. A null means the host can't tell. This call checks nothing.
   *     tags:
   *       - Host Metrics
   *     responses:
   *       200:
   *         description: One entry per host that was checked.
   */
  router.get("/updates/summary", async (_req, res) => {
    if (!actorOr401(ctx, res)) return;
    const saved = await updates.all();
    const visible = await ctx.hosts.withAccess(saved.keys());
    res.json(
      [...saved]
        .filter(([hostId]) => visible.has(hostId))
        .map(([hostId, status]) => ({ hostId, ...status })),
    );
  });

  /**
   * @openapi
   * /plugin-api/host-metrics/health/summary:
   *   get:
   *     summary: Latest dashboard health check results for every host
   *     description: For each host the caller can connect to, the newest stored result of each of the caller's health checks marked to show on the dashboard, and the worst level among them. It reads stored results only and never runs a check.
   *     tags:
   *       - Host Metrics
   *     responses:
   *       200:
   *         description: One entry per host with at least one dashboard check result.
   *       500:
   *         description: The results could not be read.
   */
  router.get("/health/summary", async (_req, res) => {
    const userId = actorOr401(ctx, res);
    if (!userId) return;
    try {
      const out: DashboardHealth[] = [];
      const rows = (await repository.listUserChecks(userId))
        .map(({ hostId, checks }) => ({
          hostId,
          checks: parseChecks(checks).filter((c) => c.dashboard),
        }))
        .filter((row) => row.checks.length > 0);
      const visible = await ctx.hosts.withAccess(rows.map((r) => r.hostId));
      for (const { hostId, checks } of rows) {
        if (!visible.has(hostId)) continue;
        const summary = dashboardHealth(
          hostId,
          checks,
          await repository.listHealth(userId, hostId, 200),
        );
        if (summary) out.push(summary);
      }
      res.json(out);
    } catch (error) {
      log.warn("Could not read the health summary", {
        operation: "health_summary",
        error: getErrorMessage(error),
      });
      res.status(500).json({ error: "Could not read health checks" });
    }
  });

  /**
   * @openapi
   * /plugin-api/host-metrics/metrics/{id}:
   *   get:
   *     summary: Get host metrics
   *     description: Returns the latest sample for a host, including CPU, memory, swap (Linux), disk, network, processes and system information.
   *     tags:
   *       - Host Metrics
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: Host metrics data, or null before the first sample.
   *       400:
   *         description: Invalid host id.
   *       403:
   *         description: No access to this host.
   */
  router.get("/metrics/:id", validateHostId, async (req, res) => {
    const id = Number(req.params.id);
    if (!actorOr401(ctx, res)) return;
    if (!(await canConnect(id))) {
      return res.status(403).json({ error: "No access to this host" });
    }
    const sample = poller.getMetrics(id);
    // No sample yet is normal while collection starts, so it is not an error.
    if (!sample) return res.json(null);
    res.json({
      ...sample.data,
      lastChecked: new Date(sample.timestamp).toISOString(),
    });
  });

  /**
   * @openapi
   * /plugin-api/host-metrics/metrics/start/{id}:
   *   post:
   *     summary: Start metrics collection
   *     description: Opens an SSH connection from the tab, where a TOTP prompt can be answered, and starts collecting metrics for the host.
   *     tags:
   *       - Host Metrics
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     requestBody:
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               keyPassword:
   *                 type: string
   *               needs:
   *                 type: array
   *                 items:
   *                   type: string
   *                 description: The ids of the cards the viewer shows, plus updates for the update check. Only these are read from the host. Without it everything is.
   *     responses:
   *       200:
   *         description: Metrics collection started, or a TOTP code is required.
   *       401:
   *         description: The host needs a sign-in step first.
   *       404:
   *         description: Host not found.
   *       409:
   *         description: The host key is not trusted yet or has changed.
   *       500:
   *         description: Failed to start metrics collection.
   */
  router.post("/metrics/start/:id", validateHostId, async (req, res) => {
    const id = Number(req.params.id);
    const userId = actorOr401(ctx, res);
    if (!userId) return;
    try {
      const host = await poller.resolve(id, userId);
      if (!host) {
        return res.status(404).json({
          error: "Host not found",
          connectionLogs: [
            {
              type: "error",
              stage: "stats_connecting",
              message: "Host not found",
            },
          ],
        });
      }
      const keyPassword =
        typeof req.body?.keyPassword === "string" && req.body.keyPassword
          ? req.body.keyPassword
          : undefined;
      const result = await startInteractive(
        interactive(req),
        host,
        userId,
        keyPassword,
      );
      res.status(result.status).json(result.body);
    } catch (error) {
      log.error("Failed to start metrics collection", error, {
        operation: "metrics_start_error",
        hostId: id,
      });
      res.status(500).json({ error: "Failed to start metrics collection" });
    }
  });

  /**
   * @openapi
   * /plugin-api/host-metrics/metrics/stop/{id}:
   *   post:
   *     summary: Stop metrics collection
   *     description: Closes the tab's connection and drops its viewer, which stops polling when it was the last one.
   *     tags:
   *       - Host Metrics
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     requestBody:
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               viewerSessionId:
   *                 type: string
   *     responses:
   *       200:
   *         description: Metrics collection stopped.
   */
  router.post("/metrics/stop/:id", validateHostId, async (req, res) => {
    const id = Number(req.params.id);
    const userId = actorOr401(ctx, res);
    if (!userId) return;
    sessions.close(sessionKey(id, userId));
    const { viewerSessionId } = (req.body ?? {}) as {
      viewerSessionId?: unknown;
    };
    if (typeof viewerSessionId === "string" && viewerSessionId) {
      poller.unregisterViewer(id, viewerSessionId, userId);
    } else if (await canConnect(id)) {
      poller.pause(id);
    }
    res.json({ success: true });
  });

  /**
   * @openapi
   * /plugin-api/host-metrics/metrics/connect-totp:
   *   post:
   *     summary: Submit a TOTP code
   *     description: Answers the TOTP prompt a metrics connection is waiting on.
   *     tags:
   *       - Host Metrics
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               sessionId:
   *                 type: string
   *               totpCode:
   *                 type: string
   *     responses:
   *       200:
   *         description: Connected.
   *       400:
   *         description: Missing sessionId or totpCode.
   *       401:
   *         description: TOTP verification failed.
   *       404:
   *         description: TOTP session not found or expired.
   *       429:
   *         description: Too many TOTP attempts.
   */
  router.post("/metrics/connect-totp", async (req, res) => {
    const userId = actorOr401(ctx, res);
    if (!userId) return;
    const { sessionId, totpCode } = (req.body ?? {}) as {
      sessionId?: unknown;
      totpCode?: unknown;
    };
    if (typeof sessionId !== "string" || typeof totpCode !== "string") {
      return res.status(400).json({ error: "Missing sessionId or totpCode" });
    }
    const result = await submitTotp(
      interactive(req),
      userId,
      sessionId,
      totpCode,
    );
    res.status(result.status).json(result.body);
  });

  /**
   * @openapi
   * /plugin-api/host-metrics/metrics/heartbeat:
   *   post:
   *     summary: Keep a metrics viewer alive
   *     description: A viewer without a heartbeat for two minutes is dropped.
   *     tags:
   *       - Host Metrics
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               viewerSessionId:
   *                 type: string
   *               needs:
   *                 type: array
   *                 items:
   *                   type: string
   *                 description: The ids of the cards the viewer shows, plus updates for the update check. Only these are read from the host. Without it everything is.
   *     responses:
   *       200:
   *         description: Heartbeat updated.
   *       400:
   *         description: Invalid viewerSessionId.
   *       404:
   *         description: Viewer session not found.
   */
  router.post("/metrics/heartbeat", (req, res) => {
    const userId = actorOr401(ctx, res);
    if (!userId) return;
    const { viewerSessionId } = (req.body ?? {}) as {
      viewerSessionId?: unknown;
    };
    if (typeof viewerSessionId !== "string" || !viewerSessionId) {
      return res.status(400).json({ error: "Invalid viewerSessionId" });
    }
    if (poller.updateHeartbeat(viewerSessionId, userId, readNeeds(req.body))) {
      return res.json({ success: true });
    }
    res.status(404).json({ error: "Viewer session not found" });
  });

  /**
   * @openapi
   * /plugin-api/host-metrics/metrics/register-viewer:
   *   post:
   *     summary: Register a metrics viewer
   *     description: Starts polling a host while something shows its metrics. Answers skipped instead of failing when the host has no metrics.
   *     tags:
   *       - Host Metrics
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               hostId:
   *                 type: integer
   *               needs:
   *                 type: array
   *                 items:
   *                   type: string
   *                 description: The ids of the cards the viewer shows, plus updates for the update check. Only these are read from the host. Without it everything is.
   *     responses:
   *       200:
   *         description: Viewer registered, or skipped with a reason.
   *       400:
   *         description: Invalid hostId.
   */
  router.post("/metrics/register-viewer", async (req, res) => {
    const userId = actorOr401(ctx, res);
    if (!userId) return;
    const { hostId } = (req.body ?? {}) as { hostId?: unknown };
    if (
      typeof hostId !== "number" ||
      !Number.isInteger(hostId) ||
      hostId <= 0
    ) {
      return res.status(400).json({ error: "Invalid hostId" });
    }
    const skipped = (reason: string) =>
      res.json({ success: true, skipped: true, reason });
    try {
      const host = await poller.resolve(hostId, userId);
      if (!host) return skipped("host_not_found");
      const hasSession = () =>
        !!sessions.get(sessionKey(hostId, userId))?.isConnected;
      if (!(await supportsMetrics(host, ctx.ssh, hasSession)))
        return skipped("metrics_unsupported");
      if (!(await poller.settingsFor(hostId)).metricsEnabled) {
        return skipped("metrics_disabled");
      }
      const viewerSessionId = newSessionId("viewer");
      poller.registerViewer(
        hostId,
        viewerSessionId,
        userId,
        readNeeds(req.body),
      );
      res.json({ success: true, viewerSessionId });
    } catch (error) {
      log.warn("Failed to register viewer", {
        operation: "register_viewer_error",
        hostId,
        error: getErrorMessage(error),
      });
      res.json({ success: false, skipped: true, reason: "internal_error" });
    }
  });

  /**
   * @openapi
   * /plugin-api/host-metrics/metrics/unregister-viewer:
   *   post:
   *     summary: Unregister a metrics viewer
   *     description: Drops a viewer. Polling stops with the last one.
   *     tags:
   *       - Host Metrics
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               hostId:
   *                 type: integer
   *               viewerSessionId:
   *                 type: string
   *     responses:
   *       200:
   *         description: Viewer unregistered.
   *       400:
   *         description: Invalid hostId or viewerSessionId.
   */
  router.post("/metrics/unregister-viewer", (req, res) => {
    const userId = actorOr401(ctx, res);
    if (!userId) return;
    const { hostId, viewerSessionId } = (req.body ?? {}) as {
      hostId?: unknown;
      viewerSessionId?: unknown;
    };
    if (typeof hostId !== "number" || !hostId) {
      return res.status(400).json({ error: "Invalid hostId" });
    }
    if (typeof viewerSessionId !== "string" || !viewerSessionId) {
      return res.status(400).json({ error: "Invalid viewerSessionId" });
    }
    poller.unregisterViewer(hostId, viewerSessionId, userId);
    res.json({ success: true });
  });

  /**
   * @openapi
   * /plugin-api/host-metrics/metrics/history/{id}:
   *   get:
   *     summary: Get metrics history
   *     description: Returns stored CPU, memory, swap, disk and network samples for a host over a range. swap_percent is null for older samples, unavailable readings and hosts with no swap.
   *     tags:
   *       - Host Metrics
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *       - in: query
   *         name: range
   *         schema:
   *           type: string
   *           enum: [1h, 6h, 24h, 7d, 30d]
   *       - in: query
   *         name: from
   *         schema:
   *           type: string
   *       - in: query
   *         name: to
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: The samples in the range.
   *       400:
   *         description: Invalid range or dates.
   *       403:
   *         description: No access to this host.
   */
  router.get("/metrics/history/:id", validateHostId, async (req, res) => {
    const hostId = Number(req.params.id);
    if (!actorOr401(ctx, res)) return;
    try {
      if (!(await canConnect(hostId))) {
        return res.status(403).json({ error: "Access denied" });
      }
      const { range, from, to } = req.query as Record<
        string,
        string | undefined
      >;
      let fromDate: Date;
      let toDate = new Date();
      if (range) {
        const offsetMs = RANGE_OFFSETS[range];
        if (!offsetMs) {
          return res
            .status(400)
            .json({ error: "Invalid range. Use 1h, 6h, 24h, 7d, or 30d" });
        }
        fromDate = new Date(Date.now() - offsetMs);
      } else if (from && to) {
        fromDate = new Date(from);
        toDate = new Date(to);
        if (isNaN(fromDate.getTime()) || isNaN(toDate.getTime())) {
          return res.status(400).json({ error: "Invalid from/to date format" });
        }
      } else {
        fromDate = new Date(Date.now() - 24 * 60 * 60 * 1000);
      }

      const rows = (
        await repository.listSamples(
          hostId,
          sqlTimestamp(fromDate),
          sqlTimestamp(toDate),
        )
      ).map((row) => ({
        ts: row.ts,
        cpu_percent: row.cpuPercent,
        mem_percent: row.memPercent,
        swap_percent: row.swapPercent ?? null,
        disk_percent: row.diskPercent,
        net_rx_bytes: row.netRxBytes,
        net_tx_bytes: row.netTxBytes,
      }));
      res.json({
        rows,
        fromTs: fromDate.toISOString(),
        toTs: toDate.toISOString(),
      });
    } catch (error) {
      log.error("Failed to fetch metrics history", error, {
        operation: "metrics_history_fetch_error",
        hostId,
      });
      res.status(500).json({ error: "Failed to fetch metrics history" });
    }
  });

  /**
   * @openapi
   * /plugin-api/host-metrics/host-metrics/preferences/{id}:
   *   get:
   *     summary: Get the Host Metrics layout for a host
   *     description: Returns the current user's saved card layout for the host, or a default layout from the host's enabled widgets when none is saved.
   *     tags:
   *       - Host Metrics
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: The layout for this host.
   *       403:
   *         description: No access to this host.
   */
  router.get(
    "/host-metrics/preferences/:id",
    validateHostId,
    async (req, res) => {
      const userId = actorOr401(ctx, res);
      if (!userId) return;
      const hostId = Number(req.params.id);
      try {
        if (!(await canConnect(hostId))) {
          return res.status(403).json({ error: "No access to this host" });
        }
        const saved = await repository.findLayout(userId, hostId);
        if (saved) {
          try {
            const parsed = sanitizeLayout(JSON.parse(saved));
            if (parsed) return res.json({ layout: parsed });
          } catch {
            // fall through to the default
          }
        }
        const settings = await poller.settingsFor(hostId);
        res.json({ layout: defaultLayoutFromWidgets(settings.enabledWidgets) });
      } catch (error) {
        log.error("Failed to fetch host metrics preferences", error, {
          operation: "host_metrics_prefs_fetch_error",
          hostId,
        });
        res
          .status(500)
          .json({ error: "Failed to fetch host metrics preferences" });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/host-metrics/host-metrics/preferences/{id}:
   *   post:
   *     summary: Save the Host Metrics layout for a host
   *     description: Saves the current user's card layout for the host. For the host's owner it also updates the host's enabled widgets.
   *     tags:
   *       - Host Metrics
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               slots:
   *                 type: array
   *                 items:
   *                   type: object
   *               columns:
   *                 type: integer
   *     responses:
   *       200:
   *         description: Layout saved.
   *       400:
   *         description: Invalid layout.
   *       403:
   *         description: No access to this host.
   */
  router.post(
    "/host-metrics/preferences/:id",
    validateHostId,
    async (req, res) => {
      const userId = actorOr401(ctx, res);
      if (!userId) return;
      const hostId = Number(req.params.id);
      try {
        const access = await ctx.hosts.checkAccess(hostId, "connect");
        if (!access.hasAccess) {
          return res.status(403).json({ error: "No access to this host" });
        }
        const layout = sanitizeLayout(req.body);
        if (!layout) return res.status(400).json({ error: "Invalid layout" });

        await repository.saveLayout(userId, hostId, JSON.stringify(layout));
        if (access.isOwner) {
          await ctx.settings.setHost(
            hostId,
            "enabledWidgets",
            deriveEnabledWidgets(layout.slots),
          );
        }
        res.json({ success: true });
      } catch (error) {
        log.error("Failed to save host metrics preferences", error, {
          operation: "host_metrics_prefs_save_error",
          hostId,
        });
        res
          .status(500)
          .json({ error: "Failed to save host metrics preferences" });
      }
    },
  );

  registerLayoutTemplateRoutes(router, deps);
  registerTransferRoutes(router, deps);

  const assertAccess = async (
    hostId: number,
    level: PluginHostShareLevel,
  ): Promise<string> => {
    const userId = ctx.currentActor();
    if (!userId) throw new AccessDeniedError("Authentication required");
    const access = await ctx.hosts.checkAccess(hostId, level);
    if (!access.hasAccess) {
      if (
        level !== "connect" &&
        (await ctx.hosts.checkAccess(hostId, "connect")).hasAccess
      ) {
        throw editAccessDenied();
      }
      throw new AccessDeniedError();
    }
    return userId;
  };

  const runOnHost: RunOnHost = async (hostId, level, fn) => {
    const userId = await assertAccess(hostId, level);
    const host = await poller.resolve(hostId, userId);
    if (!host) throw new AccessDeniedError("Host not found");
    return ctx.ssh.withConnection(host, MANAGER_CONNECTION, (client) =>
      fn(client as never, {
        id: host.id,
        userId: host.userId,
        actorId: userId,
        sudoPassword: sudoPasswordOf(host),
        enableDocker: !!host.enableDocker,
      }),
    );
  };

  registerOperations(ctx, runOnHost, repository);

  registerManagerRoutes(router, {
    runAction: (actionId, options) => ctx.operations.run(actionId, options),
    validateHostId,
    log,
    repository,
    recordHealth: deps.recordHealth,
    onDispose: (fn) => ctx.disposables.add(fn),
    liveConfig: async (hostId) => {
      const [enabled, min, host] = await Promise.all([
        ctx.settings.get<boolean>("liveEnabled"),
        ctx.settings.get<number>("liveMinInterval"),
        ctx.settings.getAll("host", hostId),
      ]);
      const minSeconds = Number(min);
      return {
        enabled: enabled !== false && host.metricsEnabled !== false,
        minSeconds:
          Number.isFinite(minSeconds) && minSeconds >= 0.25 ? minSeconds : 2,
      };
    },
    assertAccess,
    runOnHost,
  });
}
