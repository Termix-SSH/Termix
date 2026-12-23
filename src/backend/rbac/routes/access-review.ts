import type { Router, Response } from "express";
import type { AuthenticatedRequest } from "../../../types/index.js";
import { createCurrentAccessReviewRepository } from "../../database/repositories/factory.js";
import { attachmentHeader } from "../../http/content-disposition.js";
import { databaseLogger } from "../../logging/logger.js";
import { accessReviewCsv } from "../access-review.js";
import { authenticateJWT, permissionManager } from "./guards.js";

export function registerAccessReviewRoutes(router: Router): void {
  /**
   * @openapi
   * /rbac/access-review:
   *   get:
   *     summary: List every share
   *     description: Every host, folder and credential share on the server, with who has it, at what level, who gave it and when it ends. Needs admin.users.view.
   *     tags:
   *       - RBAC
   *     parameters:
   *       - in: query
   *         name: kind
   *         schema:
   *           type: string
   *           enum: [host, folder, credential]
   *       - in: query
   *         name: userId
   *         schema:
   *           type: string
   *         description: Shares this user has or owns.
   *       - in: query
   *         name: roleId
   *         schema:
   *           type: integer
   *       - in: query
   *         name: limit
   *         schema:
   *           type: integer
   *           maximum: 500
   *       - in: query
   *         name: offset
   *         schema:
   *           type: integer
   *       - in: query
   *         name: format
   *         schema:
   *           type: string
   *           enum: [json, csv]
   *     responses:
   *       200:
   *         description: Shares, newest first, or a CSV file of all of them.
   *       403:
   *         description: Not authorized.
   *       500:
   *         description: Failed to list shares.
   */
  router.get(
    "/access-review",
    authenticateJWT,
    permissionManager.requirePermission("admin.users.view"),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const query = req.query ?? {};
        const kind =
          query.kind === "host" ||
          query.kind === "folder" ||
          query.kind === "credential"
            ? query.kind
            : undefined;
        const userId =
          typeof query.userId === "string" && query.userId
            ? query.userId
            : undefined;
        const rawRole = Number(query.roleId);
        const roleId = Number.isInteger(rawRole) ? rawRole : undefined;

        const rows = await createCurrentAccessReviewRepository().list({
          kind,
          userId,
          roleId,
        });

        if (query.format === "csv") {
          res.setHeader("Content-Type", "text/csv; charset=utf-8");
          res.setHeader(
            "Content-Disposition",
            attachmentHeader("termix-access-review.csv"),
          );
          return res.send(accessReviewCsv(rows));
        }

        const rawLimit = Number(query.limit);
        const limit =
          Number.isFinite(rawLimit) && rawLimit > 0
            ? Math.min(Math.floor(rawLimit), 500)
            : 100;
        const rawOffset = Number(query.offset);
        const offset =
          Number.isFinite(rawOffset) && rawOffset > 0
            ? Math.floor(rawOffset)
            : 0;
        res.json({
          shares: rows.slice(offset, offset + limit),
          total: rows.length,
          limit,
          offset,
        });
      } catch (error) {
        databaseLogger.error("Failed to list shares for review", error, {
          operation: "access_review",
        });
        res.status(500).json({ error: "Failed to list shares" });
      }
    },
  );
}
