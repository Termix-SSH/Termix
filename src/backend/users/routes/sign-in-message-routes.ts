import type { RequestHandler, Router } from "express";
import type { AuthenticatedRequest } from "../../../types/index.js";
import { auditSettingChange } from "../../audit/audit-logger.js";
import { createCurrentSettingsRepository } from "../../database/repositories/factory.js";
import { authLogger } from "../../logging/logger.js";
import { requireCurrentAdmin } from "../current-user.js";
import {
  cleanSignInMessage,
  getSignInMessage,
  MAX_SIGN_IN_MESSAGE,
  SIGN_IN_MESSAGE_KEY,
} from "../sign-in-message.js";

/** The short text an admin shows on the sign in page. */
export function registerSignInMessageRoutes(
  router: Router,
  authenticateJWT: RequestHandler,
): void {
  /**
   * @openapi
   * /users/sign-in-message:
   *   get:
   *     summary: Get the sign in page message
   *     description: Public, since the sign in page shows it before anyone is signed in. Empty when there is none.
   *     tags:
   *       - Users
   *     responses:
   *       200:
   *         description: The message as plain text.
   *       500:
   *         description: Failed to read the message.
   */
  router.get("/sign-in-message", (_req, res) => {
    try {
      res.json({ message: getSignInMessage() });
    } catch (err) {
      authLogger.error("Failed to read the sign in message", err);
      res.status(500).json({ error: "Failed to read the sign in message" });
    }
  });

  /**
   * @openapi
   * /users/sign-in-message:
   *   patch:
   *     summary: Set the sign in page message
   *     description: Admin only. Plain text, control and direction characters are removed. An empty text shows nothing.
   *     tags:
   *       - Users
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required:
   *               - message
   *             properties:
   *               message:
   *                 type: string
   *                 maxLength: 500
   *     responses:
   *       200:
   *         description: The message as saved.
   *       400:
   *         description: Not a text, or too long.
   *       403:
   *         description: Not authorized.
   *       500:
   *         description: Failed to save the message.
   */
  router.patch("/sign-in-message", authenticateJWT, async (req, res) => {
    try {
      if (!(await requireCurrentAdmin((req as AuthenticatedRequest).userId))) {
        return res.status(403).json({ error: "Not authorized" });
      }
      const raw: unknown = req.body?.message;
      if (typeof raw !== "string") {
        return res.status(400).json({ error: "message must be text" });
      }
      const message = cleanSignInMessage(raw);
      if (message.length > MAX_SIGN_IN_MESSAGE) {
        return res.status(400).json({
          error: `message can be up to ${MAX_SIGN_IN_MESSAGE} characters`,
        });
      }
      await createCurrentSettingsRepository().set(SIGN_IN_MESSAGE_KEY, message);
      await auditSettingChange(req, SIGN_IN_MESSAGE_KEY, message);
      res.json({ message });
    } catch (err) {
      authLogger.error("Failed to save the sign in message", err);
      res.status(500).json({ error: "Failed to save the sign in message" });
    }
  });
}
