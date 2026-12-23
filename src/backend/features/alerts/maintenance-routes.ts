import type { Request, Response, Router } from "express";
import type { MaintenanceWindow } from "../../../types/alerts/types.js";
import type { FeatureContext } from "../types.js";
import { actor } from "../shared/requests.js";
import { folderCovers, type Maintenance } from "./maintenance.js";
import { positiveInt } from "./route-values.js";
import type { AlertStream } from "./stream.js";
import { readWindow } from "./time-values.js";
import type { MaintenanceRow, TimedRepository } from "./timed-repository.js";

const MAX_MINUTES = 30 * 24 * 60;
const MAX_AHEAD_MS = 366 * 24 * 60 * 60 * 1000;
const MAX_WINDOWS = 200;

interface Deps {
  ctx: FeatureContext;
  timed: TimedRepository;
  maintenance: Maintenance;
  stream: AlertStream;
}

type NewWindow = Omit<MaintenanceRow, "id" | "createdAt">;

export function registerMaintenanceRoutes(router: Router, deps: Deps): void {
  const { ctx, timed, maintenance, stream } = deps;

  const changed = () => {
    for (const userId of stream.users()) {
      stream.publish(userId, "maintenance", {});
    }
  };

  const canEdit = async (hostId: number) =>
    (await ctx.hosts.checkAccess(hostId, "edit")).hasAccess;

  /** The hosts a window covers, among those the caller can see. */
  async function coveredHosts(row: MaintenanceRow) {
    const hosts = await ctx.hosts.list();
    return hosts.filter((host) =>
      row.hostId != null
        ? host.id === Number(row.hostId)
        : !!row.folder && folderCovers(row.folder, host.folder),
    );
  }

  async function mayRemove(
    userId: string,
    row: MaintenanceRow,
  ): Promise<boolean> {
    if (row.userId === userId) return true;
    const hosts = await coveredHosts(row);
    if (!hosts.length) return false;
    for (const host of hosts) {
      if (!(await canEdit(host.id))) return false;
    }
    return true;
  }

  async function readInput(
    userId: string,
    body: Record<string, unknown>,
  ): Promise<{ status: number; error: string } | NewWindow> {
    const bad = (error: string, status = 400) => ({ status, error });
    const hostId = positiveInt(body.hostId);
    const folder =
      typeof body.folder === "string" ? body.folder.trim().slice(0, 500) : "";
    if (!hostId === !folder) return bad("Name a host or a folder");

    if (hostId) {
      if (!(await canEdit(hostId))) {
        return bad("You need edit rights on this host", 403);
      }
    } else {
      let editable = false;
      for (const host of await ctx.hosts.list()) {
        if (folderCovers(folder, host.folder) && (await canEdit(host.id))) {
          editable = true;
          break;
        }
      }
      if (!editable) {
        return bad("You need edit rights on a host in this folder", 403);
      }
    }

    const reason =
      typeof body.reason === "string" ? body.reason.trim().slice(0, 200) : "";
    const window: NewWindow = {
      userId,
      hostId,
      folder: folder || null,
      reason: reason || null,
      startsAt: null,
      endsAt: null,
      days: null,
      fromTime: null,
      toTime: null,
      zone: null,
    };

    if (body.repeat !== undefined) {
      const repeat = readWindow(body.repeat);
      if (!repeat) return bad("The repeating times are not valid");
      return {
        ...window,
        days: JSON.stringify(repeat.days),
        fromTime: repeat.from,
        toTime: repeat.to,
        zone: repeat.zone,
      };
    }

    const now = Date.now();
    const minutes = positiveInt(body.minutes);
    const end = minutes
      ? now + Math.min(minutes, MAX_MINUTES) * 60_000
      : Date.parse(String(body.until ?? ""));
    if (!(end > now) || end - now > MAX_AHEAD_MS) {
      return bad("The end time must be within a year from now");
    }
    return {
      ...window,
      startsAt: new Date(now).toISOString(),
      endsAt: new Date(end).toISOString(),
    };
  }

  /**
   * @openapi
   * /plugin-api/alerts/maintenance:
   *   get:
   *     summary: List maintenance windows for the caller's hosts
   *     description: Windows the caller made, and windows covering a host they can reach. Ended one time windows are left out.
   *     tags:
   *       - Alerts
   *     responses:
   *       200:
   *         description: The windows, each with who made it, why, and whether it is muting now.
   */
  router.get("/maintenance", async (_req: Request, res: Response) => {
    const userId = actor(ctx);
    const now = Date.now();
    const windows: (MaintenanceWindow & { hostName: string | null })[] = [];
    for (const row of await timed.listMaintenance()) {
      if (row.endsAt && Date.parse(row.endsAt) <= now) continue;
      const hosts = await coveredHosts(row);
      if (row.userId !== userId && !hosts.length) continue;
      windows.push({
        ...(await maintenance.view(row, now)),
        hostName: row.hostId != null ? (hosts[0]?.name ?? null) : null,
        canRemove: await mayRemove(userId, row),
      });
    }
    res.json(windows);
  });

  /**
   * @openapi
   * /plugin-api/alerts/maintenance/hosts:
   *   get:
   *     summary: Which of the caller's hosts are muted right now
   *     tags:
   *       - Alerts
   *     responses:
   *       200:
   *         description: Each muted host with when it ends, who muted it and why.
   */
  router.get("/maintenance/hosts", async (_req: Request, res: Response) => {
    actor(ctx);
    const ids = (await ctx.hosts.list()).map((host) => host.id);
    res.json(await maintenance.mutedHosts(ids, Date.now()));
  });

  /**
   * @openapi
   * /plugin-api/alerts/maintenance:
   *   post:
   *     summary: Mute alerts for a host or a folder
   *     description: Mutes them for everyone. Needs edit rights on the host. Give one of minutes, until or repeat.
   *     tags:
   *       - Alerts
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               hostId:
   *                 type: integer
   *               folder:
   *                 type: string
   *                 description: A folder path like "Home / Lab". Covers its subfolders.
   *               reason:
   *                 type: string
   *               minutes:
   *                 type: integer
   *               until:
   *                 type: string
   *                 format: date-time
   *               repeat:
   *                 type: object
   *                 properties:
   *                   days:
   *                     type: array
   *                     items:
   *                       type: integer
   *                   from:
   *                     type: string
   *                     description: HH:MM
   *                   to:
   *                     type: string
   *                     description: HH:MM
   *                   zone:
   *                     type: string
   *     responses:
   *       201:
   *         description: The new window.
   *       400:
   *         description: The window is not valid.
   *       403:
   *         description: No edit rights on the host or folder.
   */
  router.post("/maintenance", async (req: Request, res: Response) => {
    const userId = actor(ctx);
    const input = await readInput(
      userId,
      (req.body ?? {}) as Record<string, unknown>,
    );
    if ("error" in input) {
      return res.status(input.status).json({ error: input.error });
    }
    const mine = (await timed.listMaintenance()).filter(
      (row) => row.userId === userId,
    );
    if (mine.length >= MAX_WINDOWS) {
      return res.status(400).json({ error: "Too many maintenance windows" });
    }
    const id = await timed.addMaintenance(input);
    await ctx.audit.record({
      action: "maintenance_start",
      details: `Muted alerts for ${input.hostId ? `host ${input.hostId}` : `folder ${input.folder}`}`,
      success: true,
      ...(input.hostId
        ? { resourceType: "host", resourceId: String(input.hostId) }
        : {}),
    });
    changed();
    const row = (await timed.getMaintenance(id))!;
    res.status(201).json(await maintenance.view(row, Date.now()));
  });

  /**
   * @openapi
   * /plugin-api/alerts/maintenance/{id}:
   *   delete:
   *     summary: End a maintenance window
   *     tags:
   *       - Alerts
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: Ended.
   *       404:
   *         description: No such window, or not one the caller may end.
   */
  router.delete("/maintenance/:id", async (req: Request, res: Response) => {
    const userId = actor(ctx);
    const id = positiveInt(req.params.id);
    const row = id ? await timed.getMaintenance(id) : null;
    if (!id || !row || !(await mayRemove(userId, row))) {
      return res.status(404).json({ error: "Maintenance window not found" });
    }
    // One already running keeps its past time out of the uptime history.
    if (row.startsAt && Date.parse(row.startsAt) < Date.now()) {
      await timed.endMaintenance(id, new Date().toISOString());
    } else {
      await timed.deleteMaintenance(id);
    }
    await ctx.audit.record({
      action: "maintenance_end",
      details: `Ended a maintenance window for ${row.hostId ? `host ${row.hostId}` : `folder ${row.folder}`}`,
      success: true,
      ...(row.hostId != null
        ? { resourceType: "host", resourceId: String(row.hostId) }
        : {}),
    });
    changed();
    res.json({ success: true });
  });
}
