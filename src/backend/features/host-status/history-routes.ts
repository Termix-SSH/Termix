import type { Request, Response, Router } from "express";
import {
  formatPercent,
  type HostHistory,
} from "../../../types/host-status/history.js";
import { csvLine, fileNamePart, isoWithOffset } from "../../utils/csv.js";
import { actorOr401 } from "../shared/requests.js";
import type { FeatureContext } from "../types.js";
import type { StatusHistory } from "./history.js";

const MAX_HOSTS = 1000;

/** The changes of a history as CSV, oldest first. */
export function historyCsv(history: HostHistory, zone: string): string {
  return [
    csvLine(["from", "to", "state", "duration (seconds)", "down share (%)"]),
    ...history.segments.map((segment) =>
      csvLine([
        isoWithOffset(segment.from, zone),
        isoWithOffset(segment.to, zone),
        segment.state,
        Math.round((segment.to - segment.from) / 1000),
        segment.down === undefined ? "" : formatPercent(segment.down * 100),
      ]),
    ),
  ].join("");
}

export function registerHistoryRoutes(
  router: Router,
  ctx: FeatureContext,
  history: StatusHistory,
): void {
  const canSee = async (hostId: number) =>
    (await ctx.hosts.checkAccess(hostId, "connect")).hasAccess;

  /** Answers the refusal itself, resolving null. */
  const hostFrom = async (req: Request, res: Response) => {
    const hostId = Number(req.params.id);
    if (!Number.isSafeInteger(hostId) || hostId <= 0) {
      res.status(400).json({ error: "Invalid host ID" });
      return null;
    }
    if (!actorOr401(ctx, res)) return null;
    if (!(await canSee(hostId))) {
      res.status(403).json({ error: "No access to this host" });
      return null;
    }
    return hostId;
  };

  const failed = (res: Response, error: unknown) => {
    ctx.log.error("Failed to read online history", error);
    if (!res.headersSent) {
      res.status(500).json({ error: "Failed to read online history" });
    }
  };

  /**
   * @openapi
   * /plugin-api/host-status/history:
   *   get:
   *     summary: Get the online percent of several hosts
   *     description: The share of the last days each host was online, leaving out time it was not checked or was in maintenance. Hosts the caller can't see are left out.
   *     tags:
   *       - Host Status
   *     parameters:
   *       - in: query
   *         name: hostIds
   *         required: true
   *         schema:
   *           type: string
   *         description: Comma separated ids.
   *       - in: query
   *         name: days
   *         schema:
   *           type: integer
   *           enum: [7, 30, 90]
   *     responses:
   *       200:
   *         description: A map of host ids to a percent, or null when nothing was measured.
   *       401:
   *         description: Not authenticated.
   */
  router.get("/history", async (req, res) => {
    if (!actorOr401(ctx, res)) return;
    try {
      const days = ["7", "90"].includes(String(req.query.days))
        ? (String(req.query.days) as "7" | "90")
        : "30";
      const ids = String(req.query.hostIds ?? "")
        .split(",")
        .map(Number)
        .filter((id) => Number.isSafeInteger(id) && id > 0)
        .slice(0, MAX_HOSTS);
      const percent: Record<number, number | null> = {};
      const visible = [...(await ctx.hosts.withAccess(ids))];
      for (const [id, found] of await history.readMany(visible)) {
        percent[id] = found.percent[days];
      }
      res.json({ percent });
    } catch (error) {
      failed(res, error);
    }
  });

  /**
   * @openapi
   * /plugin-api/host-status/history/{id}:
   *   get:
   *     summary: Get the online history of a host
   *     description: When the host was online, offline, not checked or in maintenance, its outages and the percent online over 7, 30 and 90 days. Times are epoch milliseconds.
   *     tags:
   *       - Host Status
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: The history.
   *       403:
   *         description: No access to this host.
   */
  router.get("/history/:id", async (req, res) => {
    try {
      const hostId = await hostFrom(req, res);
      if (hostId === null) return;
      res.json(await history.read(hostId));
    } catch (error) {
      failed(res, error);
    }
  });

  /**
   * @openapi
   * /plugin-api/host-status/history/{id}/csv:
   *   get:
   *     summary: Download the online history of a host as CSV
   *     tags:
   *       - Host Status
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *       - in: query
   *         name: zone
   *         schema:
   *           type: string
   *         description: IANA time zone for the times, UTC when left out.
   *     responses:
   *       200:
   *         description: A CSV file.
   *       403:
   *         description: No access to this host.
   */
  router.get("/history/:id/csv", async (req, res) => {
    try {
      const hostId = await hostFrom(req, res);
      if (hostId === null) return;
      const csv = historyCsv(
        await history.read(hostId),
        String(req.query.zone ?? "UTC"),
      );
      const host = await ctx.hosts.get(hostId);
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="termix-online-${fileNamePart(host?.name || String(hostId))}.csv"`,
      );
      res.send(csv);
    } catch (error) {
      failed(res, error);
    }
  });
}
