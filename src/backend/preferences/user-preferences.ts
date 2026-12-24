import type { AuthenticatedRequest } from "../../types/index.js";
import express, { type Request, type Response } from "express";
import { databaseLogger } from "../logging/logger.js";
import { AuthManager } from "../auth/auth-manager.js";
import { createCurrentUserPreferenceRepository } from "../database/repositories/factory.js";
import type { UserPreferenceRecord } from "../database/repositories/user-preference-repository.js";
import { parseDateFormat } from "../../types/date-format.js";
import { isValidKeybinding } from "./keybinding-validation.js";

const router = express.Router();
const authManager = AuthManager.getInstance();
const authenticateJWT = authManager.createAuthMiddleware();

const pickPreferences = (row?: UserPreferenceRecord | null) => ({
  reopenTabsOnLogin: row?.reopenTabsOnLogin ?? false,
  theme: row?.theme ?? null,
  fontSize: row?.fontSize ?? null,
  accentColor: row?.accentColor ?? null,
  uiFont: row?.uiFont ?? null,
  language: row?.language ?? null,
  dateFormat: row?.dateFormat ?? null,
  storageMode: row?.storageMode ?? "cloud",
  commandPaletteEnabled: row?.commandPaletteEnabled ?? null,
  showHostTags: row?.showHostTags ?? null,
  hostTrayOnClick: row?.hostTrayOnClick ?? null,
  pinAppRail: row?.pinAppRail ?? null,
  expandAppRailOnHover: row?.expandAppRailOnHover ?? null,
  showPinAppRailButton: row?.showPinAppRailButton ?? null,
  disableUpdateCheck: row?.disableUpdateCheck ?? null,
  confirmTabClose: row?.confirmTabClose ?? null,
  hiddenRailTabs: row?.hiddenRailTabs ?? null,
  compactHostView: row?.compactHostView ?? null,
  statusColorScheme: row?.statusColorScheme ?? null,
  customKeybindings: row?.customKeybindings ?? null,
  layoutId: row?.layoutId ?? null,
  themeId: row?.themeId ?? null,
});

const TEXT_KEYS = [
  "theme",
  "fontSize",
  "accentColor",
  "uiFont",
  "language",
  "dateFormat",
  "storageMode",
  "hiddenRailTabs",
  "customKeybindings",
];
const SWITCH_KEYS = [
  "commandPaletteEnabled",
  "pinAppRail",
  "expandAppRailOnHover",
  "showPinAppRailButton",
  "disableUpdateCheck",
  "confirmTabClose",
];

function keybindingsProblem(json: string): string | null {
  let bindings: unknown;
  try {
    bindings = JSON.parse(json);
  } catch {
    return "customKeybindings must be a JSON-encoded array";
  }
  if (!Array.isArray(bindings) || bindings.length > 200) {
    return "customKeybindings must be a JSON array of at most 200 bindings";
  }
  return bindings.every(isValidKeybinding)
    ? null
    : "Each custom keybinding must have an id, enabled flag, valid combo, and valid action";
}

/** Layout and theme ids, the same shape the plugin manifest allows. */
const LOOK_ID = /^[a-z][a-z0-9-]{1,39}$/;

/**
 * @openapi
 * /user-preferences:
 *   get:
 *     summary: Get preferences for the current user
 *     description: showHostTags, hostTrayOnClick, compactHostView and statusColorScheme are legacy fields, kept here read-only for backward compatibility; the authoritative copy is GET /host-sidebar/preferences.
 *     tags:
 *       - User Preferences
 *     responses:
 *       200:
 *         description: User preferences.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 reopenTabsOnLogin:
 *                   type: boolean
 *                 theme:
 *                   type: string
 *                   nullable: true
 *                 fontSize:
 *                   type: string
 *                   nullable: true
 *                 accentColor:
 *                   type: string
 *                   nullable: true
 *                 uiFont:
 *                   type: string
 *                   nullable: true
 *                 language:
 *                   type: string
 *                   nullable: true
 *                 dateFormat:
 *                   type: string
 *                   nullable: true
 *                   description: JSON with hour (auto, 12, 24), order (auto, dmy, mdy, ymd), zone (IANA name, empty for the device's own) and seenZone, the zone of the last device.
 *                 storageMode:
 *                   type: string
 *                   nullable: true
 *                 commandPaletteEnabled:
 *                   type: boolean
 *                   nullable: true
 *                 showHostTags:
 *                   type: boolean
 *                   nullable: true
 *                 hostTrayOnClick:
 *                   type: boolean
 *                   nullable: true
 *                 pinAppRail:
 *                   type: boolean
 *                   nullable: true
 *                 expandAppRailOnHover:
 *                   type: boolean
 *                   nullable: true
 *                 showPinAppRailButton:
 *                   type: boolean
 *                   nullable: true
 *                 disableUpdateCheck:
 *                   type: boolean
 *                   nullable: true
 *                 confirmTabClose:
 *                   type: boolean
 *                   nullable: true
 *                 hiddenRailTabs:
 *                   type: string
 *                   nullable: true
 *                 compactHostView:
 *                   type: boolean
 *                   nullable: true
 *                 statusColorScheme:
 *                   type: string
 *                   nullable: true
 *                 customKeybindings:
 *                   type: string
 *                   nullable: true
 *                   description: JSON-encoded array of the user's custom keybindings. An action's type is one of the shell's own or one a plugin declares in contributes.keybindingActions.
 *                 layoutId:
 *                   type: string
 *                   nullable: true
 *                   description: The layout this user chose, overriding the admin default. Null follows the default.
 *                 themeId:
 *                   type: string
 *                   nullable: true
 *                   description: The theme this user chose, overriding the admin default. Null follows the default.
 */
router.get("/", authenticateJWT, async (req: Request, res: Response) => {
  const userId = (req as AuthenticatedRequest).userId;
  try {
    const preferences =
      await createCurrentUserPreferenceRepository().findByUserId(userId);

    return res.json(pickPreferences(preferences));
  } catch (e) {
    databaseLogger.error("Failed to get user preferences", e, {
      operation: "get_user_preferences",
      userId,
    });
    return res.status(500).json({ error: "Failed to get user preferences" });
  }
});

/**
 * @openapi
 * /user-preferences:
 *   put:
 *     summary: Update preferences for the current user
 *     description: showHostTags, hostTrayOnClick, compactHostView and statusColorScheme are no longer accepted here -- they moved to PUT /host-sidebar/preferences as part of the sidebar redesign. Values that moved into a feature's own user settings are ignored too.
 *     tags:
 *       - User Preferences
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               reopenTabsOnLogin:
 *                 type: boolean
 *               theme:
 *                 type: string
 *               fontSize:
 *                 type: string
 *               accentColor:
 *                 type: string
 *               uiFont:
 *                 type: string
 *               language:
 *                 type: string
 *               dateFormat:
 *                 type: string
 *                 description: JSON with hour, order, zone and seenZone, as returned by GET.
 *               storageMode:
 *                 type: string
 *               commandPaletteEnabled:
 *                 type: boolean
 *               pinAppRail:
 *                 type: boolean
 *               expandAppRailOnHover:
 *                 type: boolean
 *               showPinAppRailButton:
 *                 type: boolean
 *               disableUpdateCheck:
 *                 type: boolean
 *               confirmTabClose:
 *                 type: boolean
 *               hiddenRailTabs:
 *                 type: string
 *               customKeybindings:
 *                 type: string
 *                 description: JSON-encoded array of the user's custom keybindings. Each action is checked against the shell's own types and the parameters a plugin declares for its type.
 *               layoutId:
 *                 type: string
 *                 nullable: true
 *                 description: A layout id, or null to follow the admin default.
 *               themeId:
 *                 type: string
 *                 nullable: true
 *                 description: A theme id, or null to follow the admin default.
 *     responses:
 *       200:
 *         description: Preferences updated successfully.
 */
router.put("/", authenticateJWT, async (req: Request, res: Response) => {
  const userId = (req as AuthenticatedRequest).userId;
  const body = (req.body ?? {}) as Record<string, unknown>;
  const refuse = (error: string) => res.status(400).json({ error });
  // Whatever moved to /host-sidebar/preferences or to a feature's own settings
  // is skipped here when an old client still sends it.
  const updates: Record<string, unknown> = {};

  if (body.reopenTabsOnLogin !== undefined) {
    if (typeof body.reopenTabsOnLogin !== "boolean") {
      return refuse("reopenTabsOnLogin must be a boolean");
    }
    updates.reopenTabsOnLogin = body.reopenTabsOnLogin;
  }
  for (const key of TEXT_KEYS) {
    const value = body[key];
    if (value === undefined) continue;
    if (value !== null && typeof value !== "string") {
      return refuse(`${key} must be a string`);
    }
    updates[key] = value;
  }
  for (const key of SWITCH_KEYS) {
    const value = body[key];
    if (value === undefined) continue;
    if (value !== null && typeof value !== "boolean") {
      return refuse(`${key} must be a boolean`);
    }
    updates[key] = value;
  }
  for (const key of ["layoutId", "themeId"]) {
    const value = body[key];
    if (value === undefined) continue;
    if (value !== null && (typeof value !== "string" || !LOOK_ID.test(value))) {
      return refuse(`${key} must be a layout or theme id, or null`);
    }
    updates[key] = value;
  }

  if (typeof updates.uiFont === "string" && updates.uiFont.length > 120) {
    return refuse("uiFont is too long");
  }
  if (typeof updates.dateFormat === "string") {
    // Only known values are kept, so nothing else can be stored here.
    updates.dateFormat = JSON.stringify(parseDateFormat(updates.dateFormat));
  }
  if (typeof updates.customKeybindings === "string") {
    const problem = keybindingsProblem(updates.customKeybindings);
    if (problem) return refuse(problem);
  }
  if (Object.keys(updates).length === 0) {
    return refuse("No preferences provided");
  }
  updates.updatedAt = new Date().toISOString();

  try {
    await createCurrentUserPreferenceRepository().upsert(userId, updates);

    return res.json({ success: true, ...updates });
  } catch (e) {
    databaseLogger.error("Failed to update user preferences", e, {
      operation: "update_user_preferences",
      userId,
    });
    return res.status(500).json({ error: "Failed to update user preferences" });
  }
});

export default router;
