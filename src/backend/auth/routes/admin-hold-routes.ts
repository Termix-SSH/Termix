import type { RequestHandler, Router } from "express";
import type { AuthenticatedRequest } from "../../../types/index.js";
import { authLogger } from "../../logging/logger.js";
import { requireCurrentAdmin } from "../../users/current-user.js";
import {
  ADMIN_HOLD_ENV,
  HoldSettingLocked,
  MAX_HOLD_MINUTES,
  approveHold,
  cancelHold,
  getHoldSettings,
  listHolds,
  updateHoldMinutes,
} from "../admin-holds.js";

export function registerAdminHoldRoutes(
  router: Router,
  authenticateJWT: RequestHandler,
) {
  /**
   * @openapi
   * /users/admin-holds/settings:
   *   get:
   *     summary: Get the admin wait setting (admin only)
   *     description: How long dangerous admin changes wait on a server with two or more admins. 0 means off.
   *     tags:
   *       - Users
   *     responses:
   *       200:
   *         description: Minutes, whether the server forces it, the admin count and whether changes wait right now.
   *       403:
   *         description: Not authorized.
   */
  router.get("/admin-holds/settings", authenticateJWT, async (req, res) => {
    const userId = (req as AuthenticatedRequest).userId;
    try {
      if (!(await requireCurrentAdmin(userId))) {
        return res.status(403).json({ error: "Not authorized" });
      }
      res.json({ ...(await getHoldSettings()), envName: ADMIN_HOLD_ENV });
    } catch (err) {
      authLogger.error("Failed to read the admin wait setting", err);
      res.status(500).json({ error: "Failed to read the admin wait setting" });
    }
  });

  /**
   * @openapi
   * /users/admin-holds/settings:
   *   put:
   *     summary: Set the admin wait (admin only)
   *     description: Turning it on or making it longer applies at once. Turning it off or making it shorter waits out the current time first.
   *     tags:
   *       - Users
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               minutes:
   *                 type: integer
   *                 description: 0 turns it off.
   *     responses:
   *       200:
   *         description: Saved.
   *       202:
   *         description: The change waits for the other admins.
   *       400:
   *         description: Invalid minutes.
   *       403:
   *         description: Not authorized.
   *       409:
   *         description: Set on the server with an environment variable.
   */
  router.put("/admin-holds/settings", authenticateJWT, async (req, res) => {
    const userId = (req as AuthenticatedRequest).userId;
    try {
      if (!(await requireCurrentAdmin(userId))) {
        return res.status(403).json({ error: "Not authorized" });
      }
      const minutes = req.body?.minutes;
      if (
        typeof minutes !== "number" ||
        !Number.isInteger(minutes) ||
        minutes < 0 ||
        minutes > MAX_HOLD_MINUTES
      ) {
        return res.status(400).json({ error: "Invalid minutes" });
      }
      const result = await updateHoldMinutes(minutes, userId, req);
      res.status(result.held ? 202 : 200).json(result);
    } catch (err) {
      if (err instanceof HoldSettingLocked) {
        return res.status(409).json({ error: err.message, code: "SET_BY_ENV" });
      }
      authLogger.error("Failed to save the admin wait setting", err);
      res.status(500).json({ error: "Failed to save the admin wait setting" });
    }
  });

  /**
   * @openapi
   * /users/admin-holds:
   *   get:
   *     summary: List waiting and past admin changes (admin only)
   *     tags:
   *       - Users
   *     responses:
   *       200:
   *         description: Newest first.
   *       403:
   *         description: Not authorized.
   */
  router.get("/admin-holds", authenticateJWT, async (req, res) => {
    const userId = (req as AuthenticatedRequest).userId;
    try {
      if (!(await requireCurrentAdmin(userId))) {
        return res.status(403).json({ error: "Not authorized" });
      }
      res.json({ holds: await listHolds() });
    } catch (err) {
      authLogger.error("Failed to list admin changes", err);
      res.status(500).json({ error: "Failed to list admin changes" });
    }
  });

  /**
   * @openapi
   * /users/admin-holds/{holdId}/cancel:
   *   post:
   *     summary: Cancel a waiting admin change (admin only)
   *     tags:
   *       - Users
   *     parameters:
   *       - in: path
   *         name: holdId
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Cancelled.
   *       403:
   *         description: Not authorized.
   *       404:
   *         description: No such change.
   *       409:
   *         description: Already applied or cancelled.
   */
  router.post(
    "/admin-holds/:holdId/cancel",
    authenticateJWT,
    async (req, res) => {
      const userId = (req as AuthenticatedRequest).userId;
      try {
        if (!(await requireCurrentAdmin(userId))) {
          return res.status(403).json({ error: "Not authorized" });
        }
        const outcome = await cancelHold(
          String(req.params.holdId),
          userId,
          req,
        );
        if (outcome === "not_found") {
          return res.status(404).json({ error: "Change not found" });
        }
        if (outcome === "not_pending") {
          return res.status(409).json({ error: "This change is not waiting" });
        }
        res.json({ cancelled: true });
      } catch (err) {
        authLogger.error("Failed to cancel an admin change", err);
        res.status(500).json({ error: "Failed to cancel the change" });
      }
    },
  );

  /**
   * @openapi
   * /users/admin-holds/{holdId}/approve:
   *   post:
   *     summary: Approve a waiting admin change (admin only)
   *     description: Applies the change right away instead of after the wait. The admin who asked for it can't approve it.
   *     tags:
   *       - Users
   *     parameters:
   *       - in: path
   *         name: holdId
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Applied.
   *       403:
   *         description: Not authorized, or this is your own change.
   *       404:
   *         description: No such change.
   *       409:
   *         description: Already applied or cancelled, or it could not be applied.
   */
  router.post(
    "/admin-holds/:holdId/approve",
    authenticateJWT,
    async (req, res) => {
      const userId = (req as AuthenticatedRequest).userId;
      try {
        if (!(await requireCurrentAdmin(userId))) {
          return res.status(403).json({ error: "Not authorized" });
        }
        const outcome = await approveHold(
          String(req.params.holdId),
          userId,
          req,
        );
        switch (outcome) {
          case "applied":
            return res.json({ applied: true });
          case "own":
            return res
              .status(403)
              .json({ error: "Another admin has to approve this change" });
          case "not_found":
            return res.status(404).json({ error: "Change not found" });
          case "not_pending":
            return res
              .status(409)
              .json({ error: "This change is not waiting" });
          default:
            return res
              .status(409)
              .json({ error: "The change could not be applied" });
        }
      } catch (err) {
        authLogger.error("Failed to approve an admin change", err);
        res.status(500).json({ error: "Failed to approve the change" });
      }
    },
  );
}
