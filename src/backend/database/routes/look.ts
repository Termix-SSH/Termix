import type { AuthenticatedRequest } from "../../../types/index.js";
import express, { type Request, type Response } from "express";
import { databaseLogger } from "../../utils/logger.js";
import { AuthManager } from "../../utils/auth-manager.js";
import { isActiveAdmin } from "../../utils/permission-manager.js";
import { logAudit, getRequestMeta } from "../../utils/audit-logger.js";
import {
  createCurrentSettingsRepository,
  createCurrentUiPreferenceRepository,
  createCurrentUserPreferenceRepository,
  createCurrentUserRepository,
} from "../repositories/factory.js";
import { safeModeOn } from "../../plugins/safe-mode.js";
import {
  defaultUiPreferences,
  sanitizeUiPreferences,
} from "../../../types/ui-preferences.js";
import {
  isDensity,
  parseThemeFile,
  type ThemeFile,
} from "../../../ui/theme/theme-file.js";

/** The admin's default theme, in the settings table. */
const THEME_SETTING = "ui.theme";
/** Themes an admin added for everyone, as a JSON list. */
const SERVER_THEMES_SETTING = "ui.themes";
const THEME_ID_PATTERN = /^[a-z][a-z0-9-]{1,39}$/;
const SERVER_THEME_ID = /^server-[a-z0-9-]{1,32}$/;
const MAX_SERVER_THEMES = 20;

interface ServerTheme {
  id: string;
  theme: ThemeFile;
}

const router = express.Router();
const authManager = AuthManager.getInstance();
const authenticateJWT = authManager.createAuthMiddleware();

async function adminDefaults() {
  return {
    theme: await createCurrentSettingsRepository().get(THEME_SETTING),
  };
}

/** The stored list, each theme cleaned again on the way out. */
async function serverThemes(): Promise<ServerTheme[]> {
  const raw = await createCurrentSettingsRepository().get(
    SERVER_THEMES_SETTING,
  );
  if (!raw) return [];
  let list: unknown;
  try {
    list = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const out: ServerTheme[] = [];
  for (const entry of list) {
    const id = (entry as { id?: unknown })?.id;
    if (typeof id !== "string" || !SERVER_THEME_ID.test(id)) continue;
    const parsed = parseThemeFile((entry as { theme?: unknown }).theme);
    if (parsed.ok) out.push({ id, theme: parsed.theme });
  }
  return out;
}

async function saveServerThemes(list: ServerTheme[]): Promise<void> {
  const settings = createCurrentSettingsRepository();
  if (list.length === 0) await settings.delete(SERVER_THEMES_SETTING);
  else await settings.set(SERVER_THEMES_SETTING, JSON.stringify(list));
}

async function userLook(userId: string) {
  const row = await createCurrentUiPreferenceRepository().findByUserId(userId);
  if (!row) return {};
  try {
    return sanitizeUiPreferences(JSON.parse(row.data)).look ?? {};
  } catch {
    return {};
  }
}

async function adminActor(req: Request) {
  const userId = (req as AuthenticatedRequest).userId;
  const actor = await createCurrentUserRepository().findById(userId);
  return isActiveAdmin(actor) ? { userId, actor } : null;
}

async function audit(
  req: Request,
  userId: string,
  username: string,
  action: string,
  details: Record<string, unknown>,
) {
  const { ipAddress, userAgent } = getRequestMeta(req);
  await logAudit({
    userId,
    username,
    action,
    resourceType: "setting",
    details: JSON.stringify(details),
    ipAddress,
    userAgent,
    success: true,
  });
}

/**
 * @openapi
 * /user-preferences/look:
 *   get:
 *     summary: Get the theme to show the current user
 *     description: The user's chosen theme id, their own theme and density, the admin default, the themes an admin added for everyone and whether TERMIX_SAFE_MODE keeps plugins off. The browser picks the final theme from these.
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
 *                 themes:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       id:
 *                         type: string
 *                       theme:
 *                         type: object
 *                 own:
 *                   type: object
 *                   nullable: true
 *                 density:
 *                   type: string
 *                   enum: [compact, normal, roomy]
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
    const look = await userLook(userId);
    res.json({
      themeId: preferences?.themeId ?? null,
      defaults: await adminDefaults(),
      themes: await serverThemes(),
      own: look.theme ?? null,
      density: look.density ?? "normal",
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
 * /user-preferences/look/own:
 *   put:
 *     summary: Save the user's own theme and density
 *     description: The theme file is cleaned the same way as an import; values that can't be used are dropped. Null clears the own theme. Follows the user to their other devices.
 *     tags:
 *       - User Preferences
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               theme:
 *                 type: object
 *                 nullable: true
 *               density:
 *                 type: string
 *                 enum: [compact, normal, roomy]
 *     responses:
 *       200:
 *         description: What was saved.
 *       400:
 *         description: Not a theme file or not a density.
 *       401:
 *         description: Not signed in.
 *       500:
 *         description: Failed to save.
 */
router.put("/own", authenticateJWT, async (req: Request, res: Response) => {
  const userId = (req as AuthenticatedRequest).userId;
  const body = (req.body ?? {}) as { theme?: unknown; density?: unknown };
  if (body.density !== undefined && !isDensity(body.density))
    return res.status(400).json({ error: "Not a density" });
  const density = isDensity(body.density) ? body.density : undefined;
  let theme: ThemeFile | null | undefined;
  if (body.theme === null) theme = null;
  else if (body.theme !== undefined) {
    const parsed = parseThemeFile(body.theme);
    if (parsed.ok === false)
      return res.status(400).json({ error: parsed.error });
    theme = parsed.theme;
  }
  try {
    const repository = createCurrentUiPreferenceRepository();
    const row = await repository.findByUserId(userId);
    const stored = row
      ? sanitizeUiPreferences(JSON.parse(row.data))
      : defaultUiPreferences();
    const look = { ...(stored.look ?? {}) };
    if (theme === null) delete look.theme;
    else if (theme) look.theme = theme;
    if (density) look.density = density;
    const next = sanitizeUiPreferences({ ...stored, look });
    await repository.upsert(userId, JSON.stringify(next));
    res.json({
      own: next.look?.theme ?? null,
      density: next.look?.density ?? "normal",
    });
  } catch (error) {
    databaseLogger.error("Failed to save the own theme", error, {
      operation: "save_own_look",
      userId,
    });
    res.status(500).json({ error: "Failed to save the theme" });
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
      const admin = await adminActor(req);
      if (!admin) return res.status(403).json({ error: "Not authorized" });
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

      await audit(
        req,
        userId,
        admin.actor.username ?? userId,
        "update_default_look",
        { theme },
      );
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

/**
 * @openapi
 * /user-preferences/look/themes/{id}:
 *   put:
 *     summary: Add or replace a theme for everyone
 *     description: Admin only. The id starts with server-. The theme file is cleaned like an import; values that can't be used are dropped. At most 20 themes.
 *     tags:
 *       - User Preferences
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *     responses:
 *       200:
 *         description: Every theme on the server.
 *       400:
 *         description: Not a theme id or not a theme file, or too many themes.
 *       403:
 *         description: Not an admin.
 *       500:
 *         description: Failed to save.
 *   delete:
 *     summary: Remove a theme added for everyone
 *     description: Admin only. People who picked it go back to the default.
 *     tags:
 *       - User Preferences
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Every theme left on the server.
 *       403:
 *         description: Not an admin.
 *       404:
 *         description: No such theme.
 *       500:
 *         description: Failed to save.
 */
router.put(
  "/themes/:id",
  authenticateJWT,
  async (req: Request, res: Response) => {
    const userId = (req as AuthenticatedRequest).userId;
    try {
      const admin = await adminActor(req);
      if (!admin) return res.status(403).json({ error: "Not authorized" });
      const id = String(req.params.id);
      if (!SERVER_THEME_ID.test(id))
        return res.status(400).json({ error: "Not a server theme id" });
      const parsed = parseThemeFile(req.body);
      if (parsed.ok === false)
        return res.status(400).json({ error: parsed.error });
      const list = await serverThemes();
      const at = list.findIndex((entry) => entry.id === id);
      if (at < 0 && list.length >= MAX_SERVER_THEMES)
        return res.status(400).json({ error: "Too many themes" });
      if (at < 0) list.push({ id, theme: parsed.theme });
      else list[at] = { id, theme: parsed.theme };
      await saveServerThemes(list);
      await audit(
        req,
        userId,
        admin.actor.username ?? userId,
        "save_server_theme",
        {
          id,
          name: parsed.theme.name,
        },
      );
      res.json({ themes: list });
    } catch (error) {
      databaseLogger.error("Failed to save a server theme", error, {
        operation: "save_server_theme",
        userId,
      });
      res.status(500).json({ error: "Failed to save the theme" });
    }
  },
);

router.delete(
  "/themes/:id",
  authenticateJWT,
  async (req: Request, res: Response) => {
    const userId = (req as AuthenticatedRequest).userId;
    try {
      const admin = await adminActor(req);
      if (!admin) return res.status(403).json({ error: "Not authorized" });
      const id = String(req.params.id);
      const list = await serverThemes();
      const next = list.filter((entry) => entry.id !== id);
      if (next.length === list.length)
        return res.status(404).json({ error: "No such theme" });
      await saveServerThemes(next);
      await audit(
        req,
        userId,
        admin.actor.username ?? userId,
        "delete_server_theme",
        {
          id,
        },
      );
      res.json({ themes: next });
    } catch (error) {
      databaseLogger.error("Failed to delete a server theme", error, {
        operation: "delete_server_theme",
        userId,
      });
      res.status(500).json({ error: "Failed to delete the theme" });
    }
  },
);

export default router;
