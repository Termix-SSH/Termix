import type { RequestHandler, Router } from "express";
import type { AuthenticatedRequest } from "../../../types/index.js";
import { auditSettingChange } from "../../audit/audit-logger.js";
import { createCurrentSettingsRepository } from "../../database/repositories/factory.js";
import { authLogger } from "../../logging/logger.js";
import { requireCurrentAdmin } from "../current-user.js";
import {
  BREACH_CHECK_KEY,
  getPasswordRules,
  HIGHEST_MIN_LENGTH,
  isValidMinLength,
  LOWEST_MIN_LENGTH,
  MIN_LENGTH_KEY,
} from "../password-rules.js";

/** What a new password must look like, for the whole server. */
export function registerPasswordRulesRoutes(
  router: Router,
  authenticateJWT: RequestHandler,
): void {
  /**
   * @openapi
   * /users/password-rules:
   *   get:
   *     summary: Get the password rules
   *     description: The rules for new passwords. Sign-up and reset forms need them before anyone is signed in.
   *     tags:
   *       - Users
   *     responses:
   *       200:
   *         description: The minimum length and whether breached passwords are refused.
   *       500:
   *         description: Failed to read the password rules.
   */
  router.get("/password-rules", (_req, res) => {
    try {
      res.json(getPasswordRules());
    } catch (err) {
      authLogger.error("Failed to read the password rules", err);
      res.status(500).json({ error: "Failed to read the password rules" });
    }
  });

  /**
   * @openapi
   * /users/password-rules:
   *   patch:
   *     summary: Change the password rules
   *     description: Admin only. Counts for new passwords. Passwords people already have keep working.
   *     tags:
   *       - Users
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               minLength:
   *                 type: integer
   *                 minimum: 8
   *                 maximum: 64
   *               checkBreached:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: The rules as saved.
   *       400:
   *         description: Invalid value.
   *       403:
   *         description: Not authorized.
   *       500:
   *         description: Failed to save the password rules.
   */
  router.patch("/password-rules", authenticateJWT, async (req, res) => {
    try {
      if (!(await requireCurrentAdmin((req as AuthenticatedRequest).userId))) {
        return res.status(403).json({ error: "Not authorized" });
      }
      const { minLength, checkBreached } = (req.body ?? {}) as Record<
        string,
        unknown
      >;
      if (minLength !== undefined && !isValidMinLength(minLength)) {
        return res.status(400).json({
          error: `minLength must be ${LOWEST_MIN_LENGTH} to ${HIGHEST_MIN_LENGTH}`,
        });
      }
      if (checkBreached !== undefined && typeof checkBreached !== "boolean") {
        return res.status(400).json({ error: "checkBreached must be boolean" });
      }
      const settings = createCurrentSettingsRepository();
      if (minLength !== undefined) {
        await settings.set(MIN_LENGTH_KEY, String(minLength));
        await auditSettingChange(req, MIN_LENGTH_KEY, String(minLength));
      }
      if (checkBreached !== undefined) {
        await settings.set(BREACH_CHECK_KEY, String(checkBreached));
        await auditSettingChange(req, BREACH_CHECK_KEY, String(checkBreached));
      }
      res.json(getPasswordRules());
    } catch (err) {
      authLogger.error("Failed to save the password rules", err);
      res.status(500).json({ error: "Failed to save the password rules" });
    }
  });
}
