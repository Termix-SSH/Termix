import type { AuthenticatedRequest } from "../../../types/index.js";
import express, { type Request, type Response } from "express";
import { databaseLogger } from "../../utils/logger.js";
import { AuthManager } from "../../utils/auth-manager.js";
import { isActiveAdmin } from "../../utils/permission-manager.js";
import { logAudit, getRequestMeta } from "../../utils/audit-logger.js";
import {
  createCurrentSettingsRepository,
  createCurrentUserPreferenceRepository,
  createCurrentUserRepository,
} from "../repositories/factory.js";
import { safeModeOn } from "../../plugins/safe-mode.js";

/** The admin's default theme, in the settings table. */
export const THEME_SETTING = "ui.theme";
export const THEME_ID_PATTERN = /^[a-z][a-z0-9-]{1,39}$/;

const router = express.Router();
const authManager = AuthManager.getInstance();
const authenticateJWT = authManager.createAuthMiddleware();

async function adminDefaults() {
  return {
    theme: await createCurrentSettingsRepository().get(THEME_SETTING),
  };
}

/**
 * @openapi
 * /user-preferences/look:
 *   get:
 *     summary: Get the theme to show the current user
 *     description: The user's own theme, the admin default and whether TERMIX_SAFE_MODE keeps plugins off. The browser picks the final theme from these.
 *     tags:
 *       - User Preferences
 *     responses:
 *       200:
 *         description: What the theme is chosen from.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 themeId:
 *                   type: string
 *                   nullable: true
 *                 defaults:
 *                   type: object
 *                   properties:
 *                     theme:
 *                       type: string
 *                       nullable: true
 *                 safeMode:
 *                   type: boolean
 *       401:
 *         description: Not signed in.
 *       500:
 *         description: Failed to read the theme.
 */
router.get("/", authenticateJWT, async (req: Request, res: Response) => {
  const userId = (req as AuthenticatedRequest).userId;
  try {
    const preferences =
      await createCurrentUserPreferenceRepository().findByUserId(userId);
    res.json({
      themeId: preferences?.themeId ?? null,
      defaults: await adminDefaults(),
      safeMode: safeModeOn(),
    });
  } catch (error) {
    databaseLogger.error("Failed to get the look", error, {
      operation: "get_look",
      userId,
    });
    res.status(500).json({ error: "Failed to get the look" });
  }
});

/**
 * @openapi
 * /user-preferences/look/defaults:
 *   put:
 *     summary: Set the default theme for everyone
 *     description: Admin only. Null clears the default.
 *     tags:
 *       - User Preferences
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               theme:
 *                 type: string
 *                 nullable: true
 *     responses:
 *       200:
 *         description: The saved default.
 *       400:
 *         description: Not a theme id.
 *       403:
 *         description: Not an admin.
 *       500:
 *         description: Failed to save.
 */
router.put(
  "/defaults",
  authenticateJWT,
  async (req: Request, res: Response) => {
    const userId = (req as AuthenticatedRequest).userId;
    try {
      const actor = await createCurrentUserRepository().findById(userId);
      if (!isActiveAdmin(actor)) {
        return res.status(403).json({ error: "Not authorized" });
      }
      const theme = ((req.body ?? {}) as { theme?: unknown }).theme;
      if (
        theme !== undefined &&
        theme !== null &&
        (typeof theme !== "string" || !THEME_ID_PATTERN.test(theme))
      ) {
        return res
          .status(400)
          .json({ error: `${THEME_SETTING} must be a theme id, or null` });
      }
      const settings = createCurrentSettingsRepository();
      if (theme === null) await settings.delete(THEME_SETTING);
      else if (typeof theme === "string")
        await settings.set(THEME_SETTING, theme);

      const { ipAddress, userAgent } = getRequestMeta(req);
      await logAudit({
        userId,
        username: actor.username ?? userId,
        action: "update_default_look",
        resourceType: "setting",
        details: JSON.stringify({ theme }),
        ipAddress,
        userAgent,
        success: true,
      });
      res.json(await adminDefaults());
    } catch (error) {
      databaseLogger.error("Failed to set the default look", error, {
        operation: "set_default_look",
        userId,
      });
      res.status(500).json({ error: "Failed to set the default look" });
    }
  },
);

export default router;
