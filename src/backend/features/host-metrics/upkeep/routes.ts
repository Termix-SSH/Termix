import type { Request, Response, Router } from "express";
import type { UpkeepAction } from "../../../../types/host-metrics/upkeep.js";
import { actor, logError } from "../../shared/requests.js";
import {
  AccessDeniedError,
  editAccessDenied,
  guardedHandler,
  ManagerInputError,
  validateHostId,
} from "../managers/route-helpers.js";
import type { RouteDeps } from "../route-deps.js";
import { UpkeepChecks } from "./check.js";
import { createHostShell, NO_LOGIN } from "./host-shell.js";
import { PlannedOutages } from "./planned.js";
import { MAX_UPKEEP_HOSTS, UpkeepRuns } from "./runs.js";
import { provideMaintenanceWindows } from "../../../hosts/maintenance.js";

const ACTIONS: readonly UpkeepAction[] = ["updates", "restart", "shutdown"];
const MAX_PASSWORD = 1024;

function readPassword(raw: unknown): string {
  if (raw === undefined || raw === null || raw === "") return "";
  if (
    typeof raw !== "string" ||
    raw.length > MAX_PASSWORD ||
    /[\r\n\0]/.test(raw)
  ) {
    throw new ManagerInputError("That sudo password can't be used");
  }
  return raw;
}

function readRunRequest(body: unknown) {
  const input = (body ?? {}) as Record<string, unknown>;
  const action = ACTIONS.find((entry) => entry === input.action);
  if (!action) throw new ManagerInputError("The action is not known");
  const ids = Array.isArray(input.hostIds)
    ? [...new Set(input.hostIds.map(Number))]
    : [];
  if (
    ids.length === 0 ||
    ids.length > MAX_UPKEEP_HOSTS ||
    !ids.every((id) => Number.isSafeInteger(id) && id > 0)
  ) {
    throw new ManagerInputError(
      `1 to ${MAX_UPKEEP_HOSTS} host IDs are required`,
    );
  }
  const typed = new Map(
    Object.entries(input.sudoPasswords ?? {}).map(([id, value]) => [
      Number(id),
      readPassword(value),
    ]),
  );
  return {
    action,
    hostIds: ids,
    securityOnly: action === "updates" && input.securityOnly === true,
    passwordFor: (id: number) => typed.get(id) ?? "",
  };
}

export function registerUpkeepRoutes(router: Router, deps: RouteDeps): void {
  const { ctx, log, poller } = deps;
  const shell = createHostShell(ctx.ssh);
  const planned = new PlannedOutages(ctx.kv);
  ctx.disposables.add(provideMaintenanceWindows(planned.source));
  const failed = (error: unknown) =>
    logError(ctx, "Failed to keep planned outages", error, "upkeep_planned");
  void planned.restore().catch(failed);
  ctx.events.on("host.status", (payload) => {
    const { hostId, online } = payload as { hostId?: number; online?: boolean };
    if (hostId && online) void planned.back(hostId).catch(failed);
  });
  const checks = new UpkeepChecks(shell);
  const runs = new UpkeepRuns({
    ctx,
    log,
    shell,
    planned,
    resolve: (hostId, userId) => poller.resolve(hostId, userId),
    refresh: (host) => poller.refreshUpdates(host),
  });
  ctx.disposables.add(() => runs.dispose());
  void runs
    .resume()
    .catch((error) =>
      logError(ctx, "Failed to pick up host updates", error, "upkeep_resume"),
    );

  const assertEdit = async (hostId: number): Promise<void> => {
    const access = await ctx.hosts.checkAccess(hostId, "edit");
    if (access.hasAccess) return;
    const connect = await ctx.hosts.checkAccess(hostId, "connect");
    throw connect.hasAccess ? editAccessDenied() : new AccessDeniedError();
  };

  /**
   * @openapi
   * /plugin-api/host-metrics/upkeep/check/{id}:
   *   post:
   *     summary: Look up which updates wait on a host
   *     description: >
   *       Refreshes the host's package lists and says what an update would
   *       change. Installs nothing. Needs edit access. A check that takes
   *       longer than one request answers with pending true, and asking again
   *       waits for the same check.
   *     tags: [Host Metrics]
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema: { type: integer }
   *     requestBody:
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               updates: { type: boolean, description: False only checks that the host can be reached as root. }
   *               sudoPassword: { type: string, description: Used for this check only and never saved. }
   *     responses:
   *       200: { description: The waiting updates, or the problem that stopped the check. }
   *       400: { description: Invalid input. }
   *       403: { description: No edit access to the host. }
   *       500: { description: Internal error. }
   */
  router.post(
    "/upkeep/check/:id",
    validateHostId,
    guardedHandler(log, "upkeep_check", async (hostId, req) => {
      const userId = actor(ctx);
      await assertEdit(hostId);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const password = readPassword(body.sudoPassword);
      const host = await poller.resolve(hostId, userId);
      if (!host) throw new AccessDeniedError(NO_LOGIN);
      return checks.check(userId, host, {
        password,
        updates: body.updates !== false,
      });
    }),
  );

  /**
   * @openapi
   * /plugin-api/host-metrics/upkeep/runs:
   *   post:
   *     summary: Install updates on hosts, restart them or shut them down
   *     description: >
   *       Starts a job and answers at once. Up to 4 hosts run at a time, and
   *       one that fails does not stop the rest. An update goes on on the host
   *       when the connection drops or Termix restarts. Needs edit access to
   *       every host.
   *     tags: [Host Metrics]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [action, hostIds]
   *             properties:
   *               action: { type: string, enum: [updates, restart, shutdown] }
   *               hostIds:
   *                 type: array
   *                 maxItems: 200
   *                 items: { type: integer }
   *               securityOnly: { type: boolean, description: Only security updates, on hosts that can tell them apart. }
   *               sudoPasswords:
   *                 type: object
   *                 additionalProperties: { type: string }
   *                 description: Sudo passwords by host ID, for hosts with none saved. Used for this run only and never saved.
   *     responses:
   *       202: { description: The run started. Body has runId and jobId. }
   *       400: { description: Invalid input. }
   *       403: { description: No edit access to one of the hosts. }
   *       500: { description: Internal error. }
   */
  router.post("/upkeep/runs", async (req: Request, res: Response) => {
    try {
      const userId = actor(ctx);
      const { hostIds, ...input } = readRunRequest(req.body);
      const hosts: { id: number; name: string }[] = [];
      for (const id of hostIds) {
        await assertEdit(id);
        const host = await ctx.hosts.get(id);
        hosts.push({ id, name: host?.name || host?.ip || `#${id}` });
      }
      const { run, done } = runs.start(userId, { ...input, hosts });
      void done.catch((error) =>
        logError(ctx, "A host run failed", error, "upkeep_run"),
      );
      res.status(202).json({ runId: run.id, jobId: run.jobId });
    } catch (error) {
      if (error instanceof ManagerInputError) {
        return res.status(400).json({ error: error.message });
      }
      if (error instanceof AccessDeniedError) {
        return res.status(403).json({ error: error.message, code: error.code });
      }
      logError(ctx, "Failed to start a host run", error, "upkeep_run");
      res.status(500).json({ error: "Failed to start" });
    }
  });

  /**
   * @openapi
   * /plugin-api/host-metrics/upkeep/runs/{id}:
   *   get:
   *     summary: Get one of the caller's update, restart or shut down runs
   *     description: The last 20 runs of each person are kept in memory.
   *     tags: [Host Metrics]
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema: { type: string }
   *     responses:
   *       200: { description: The run with the state and output of each host. }
   *       404: { description: No such run for this user. }
   */
  router.get("/upkeep/runs/:id", (req: Request, res: Response) => {
    const run = runs.get(actor(ctx), String(req.params.id));
    if (!run) return res.status(404).json({ error: "Run not found" });
    res.json(run);
  });
}
