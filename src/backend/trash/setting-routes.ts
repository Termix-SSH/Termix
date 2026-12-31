import type { Request, RequestHandler, Response, Router } from "express";
import { auditSettingChange } from "../audit/audit-logger.js";
import { createCurrentSettingsRepository } from "../database/repositories/factory.js";
import { databaseLogger } from "../logging/logger.js";
import {
  expireTrash,
  MAX_TRASH_DAYS,
  trashDays,
  TRASH_DAYS_SETTING,
} from "./trash.js";

export function registerTrashSettingRoutes(
  router: Router,
  authenticateJWT: RequestHandler,
  requireAdminSettings: RequestHandler,
) {
  /**
   * @openapi
   * /host/trash/settings:
   *   get:
   *     summary: How long deleted things stay in the trash
   *     tags:
   *       - SSH
   *     responses:
   *       200:
   *         description: "{ days, max }. 0 means the trash is off."
   *   put:
   *     summary: Set how long deleted things stay in the trash
   *     description: Applies to hosts, credentials and folders of every user. 0 turns the trash off and empties it.
   *     tags:
   *       - SSH
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               days:
   *                 type: integer
   *                 minimum: 0
   *                 maximum: 365
   *     responses:
   *       200:
   *         description: The saved value.
   *       400:
   *         description: Invalid days.
   */
  router.get(
    "/trash/settings",
    authenticateJWT,
    requireAdminSettings,
    (_req: Request, res: Response) => {
      res.json({ days: trashDays(), max: MAX_TRASH_DAYS });
    },
  );

  router.put(
    "/trash/settings",
    authenticateJWT,
    requireAdminSettings,
    async (req: Request, res: Response) => {
      const days = (req.body as { days?: unknown } | undefined)?.days;
      if (
        typeof days !== "number" ||
        !Number.isInteger(days) ||
        days < 0 ||
        days > MAX_TRASH_DAYS
      ) {
        return res.status(400).json({ error: "Invalid days" });
      }
      try {
        await createCurrentSettingsRepository().set(
          TRASH_DAYS_SETTING,
          String(days),
        );
        await auditSettingChange(req, TRASH_DAYS_SETTING, days);
        // Fewer days, or none, count for what is already in there.
        await expireTrash();
        res.json({ days, max: MAX_TRASH_DAYS });
      } catch (error) {
        databaseLogger.error("Failed to save the trash setting", error, {
          operation: "trash_settings",
        });
        res.status(500).json({ error: "Failed to save the trash setting" });
      }
    },
  );
}
