import type { Express, RequestHandler } from "express";
import { readDiskSpace } from "../notify/disk-watch.js";

export function registerDiskSpaceRoute(
  app: Express,
  requireAdmin: RequestHandler,
): void {
  /**
   * @openapi
   * /database/disk-space:
   *   get:
   *     summary: Get the free space of the data disk
   *     description: Admin only. Free and total bytes of the disk that holds the data folder, and whether it is low.
   *     tags:
   *       - Database
   *     responses:
   *       200:
   *         description: The disk space, or nulls where the platform cannot say.
   *         content:
   *           application/json:
   *             schema:
   *               type: object
   *               properties:
   *                 freeBytes:
   *                   type: integer
   *                   nullable: true
   *                 totalBytes:
   *                   type: integer
   *                   nullable: true
   *                 level:
   *                   type: string
   *                   enum: [ok, low, full]
   *       401:
   *         description: Not signed in.
   *       403:
   *         description: Not an admin.
   */
  app.get("/database/disk-space", requireAdmin, async (_req, res) => {
    const space = await readDiskSpace();
    res.json(space ?? { freeBytes: null, totalBytes: null, level: "ok" });
  });
}
