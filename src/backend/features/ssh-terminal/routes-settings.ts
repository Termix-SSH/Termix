import type { TerminalRouteDeps } from "./routes.js";
import { type RequestHandler, type Router } from "express";
import { getErrorMessage } from "../../utils/error-message.js";
import { toLiveRow } from "./live-list.js";
import {
  HOST_KEYS,
  MOVABLE_USER_KEYS,
  readClientSettings,
} from "./settings.js";
import { TERMINAL_APPEARANCE_KEYS } from "../../../types/ssh-terminal/terminal-settings.js";

const WATCH_RULE_NAME_MAX = 120;
const WATCH_ALERTS_PER_MINUTE = 30;
const watchAlertTimes = new Map<string, number[]>();

/** A user's browser sends these, so a runaway rule can't flood their channels. */
function allowWatchAlert(userId: string, now = Date.now()): boolean {
  const recent = (watchAlertTimes.get(userId) ?? []).filter(
    (at) => now - at < 60_000,
  );
  const allowed = recent.length < WATCH_ALERTS_PER_MINUTE;
  if (allowed) recent.push(now);
  watchAlertTimes.set(userId, recent);
  return allowed;
}

export function registerSettingsRoutes(
  router: Router,
  { ctx, log, sessionManager }: TerminalRouteDeps,
  json: RequestHandler,
): void {
  /**
   * @openapi
   * /plugin-api/ssh-terminal/client-settings:
   *   get:
   *     summary: Terminal settings every user's terminal needs
   *     description: The admin-set session timeout and persistence flag, whether command history is on, and the touch input tuning. Readable by any signed-in user; changing them goes through the plugin's admin settings.
   *     tags:
   *       - Terminal
   *     responses:
   *       200:
   *         description: The settings.
   *       500:
   *         description: Failed to load settings.
   */
  /**
   * @openapi
   * /plugin-api/ssh-terminal/default-appearance:
   *   get:
   *     summary: The caller's default terminal look
   *     description: Theme, font, cursor and the rest of the terminal appearance from the caller's host defaults, then the server's. Used by terminals without a host, like the local terminal.
   *     tags:
   *       - Terminal
   *     responses:
   *       200:
   *         description: Appearance values keyed by setting name.
   *       401:
   *         description: Not signed in.
   */
  router.get("/default-appearance", async (_req, res) => {
    const userId = ctx.currentActor();
    if (!userId) return res.status(401).json({ error: "Sign in first" });
    try {
      const values: Record<string, unknown> = {};
      for (const key of TERMINAL_APPEARANCE_KEYS) {
        values[key] = await ctx.settings.getHostDefault(userId, key);
      }
      res.json(values);
    } catch (err) {
      log.error("Failed to load the default terminal appearance", err);
      res.status(500).json({ error: "Failed to load settings" });
    }
  });

  /**
   * @openapi
   * /plugin-api/ssh-terminal/sessions:
   *   get:
   *     summary: List my open terminal sessions
   *     description: The caller's live SSH sessions on the server, connected or detached.
   *     tags:
   *       - Terminal
   *     responses:
   *       200:
   *         description: The open sessions, newest first.
   *       401:
   *         description: Not signed in.
   */
  router.get("/sessions", (_req, res) => {
    const userId = ctx.currentActor();
    if (!userId) return res.status(401).json({ error: "Sign in first" });
    const rows = sessionManager
      .getUserSessions(userId)
      .map(toLiveRow)
      .sort((a, b) => b.createdAt - a.createdAt);
    res.json(rows);
  });

  router.get("/client-settings", async (_req, res) => {
    try {
      res.json(await readClientSettings(ctx));
    } catch (err) {
      log.error("Failed to load terminal client settings", err);
      res.status(500).json({ error: "Failed to load settings" });
    }
  });

  /**
   * @openapi
   * /plugin-api/ssh-terminal/user-settings:
   *   put:
   *     summary: Save some of the caller's terminal settings
   *     description: Writes the caller's command autocomplete and clipboard settings. The terminal uses it once, to move values a browser kept locally.
   *     tags:
   *       - Terminal
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               commandAutocomplete:
   *                 type: boolean
   *               rightClickAction:
   *                 type: string
   *                 enum: [copyPaste, menu, native]
   *               ctrlVPaste:
   *                 type: boolean
   *               copyOnSelect:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: Saved.
   *       400:
   *         description: A value the setting does not accept.
   */
  router.put("/user-settings", json, async (req, res) => {
    const userId = ctx.currentActor();
    if (!userId) return res.status(401).json({ error: "Sign in first" });
    const body = (req.body ?? {}) as Record<string, unknown>;
    try {
      for (const key of MOVABLE_USER_KEYS) {
        if (body[key] !== undefined) {
          await ctx.settings.setUser(userId, key, body[key]);
        }
      }
      res.json({ success: true });
    } catch (err) {
      res.status(400).json({ error: getErrorMessage(err, "Invalid setting") });
    }
  });

  /**
   * @openapi
   * /plugin-api/ssh-terminal/watch-alert:
   *   post:
   *     summary: Send the caller an alert for a watch rule that fired
   *     description: Sends a notification naming the rule and the host, through the caller's alert channels. Terminal output is never part of it. Needs connect access to the host and allows a limited number of alerts a minute.
   *     tags:
   *       - Terminal
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               hostId:
   *                 type: integer
   *               rule:
   *                 type: string
   *     responses:
   *       200:
   *         description: Sent.
   *       400:
   *         description: Invalid host or rule name.
   *       401:
   *         description: Not signed in.
   *       403:
   *         description: No connect access to the host.
   *       429:
   *         description: Too many alerts this minute.
   */
  router.post("/watch-alert", json, async (req, res) => {
    const userId = ctx.currentActor();
    if (!userId) return res.status(401).json({ error: "Sign in first" });
    const { hostId, rule } = (req.body ?? {}) as {
      hostId?: unknown;
      rule?: unknown;
    };
    if (
      !Number.isInteger(hostId) ||
      typeof rule !== "string" ||
      !rule.trim() ||
      rule.length > WATCH_RULE_NAME_MAX
    ) {
      return res.status(400).json({ error: "Invalid host or rule" });
    }
    try {
      const id = hostId as number;
      const access = await ctx.hosts.checkAccess(id, "connect");
      if (!access.hasAccess) {
        return res.status(403).json({ error: "Access denied to host" });
      }
      if (!allowWatchAlert(userId)) {
        return res.status(429).json({ error: "Too many alerts" });
      }
      const host = await ctx.hosts.get(id).catch(() => null);
      const hostName = host?.name || host?.ip || `#${id}`;
      await ctx.notify.send({
        title: `${rule} on ${hostName}`,
        severity: "info",
        category: "ssh-terminal.watch_rule",
        audience: { userId },
        dedupeKey: `ssh-terminal:watch:${id}:${rule}`,
        context: { hostId: id, hostName },
      });
      res.json({ success: true });
    } catch (err) {
      log.error("Failed to send a watch alert", err);
      res.status(500).json({ error: "Failed to send the alert" });
    }
  });

  /**
   * @openapi
   * /plugin-api/ssh-terminal/hosts/{hostId}/auto-tmux:
   *   put:
   *     summary: Turn auto tmux on or off for a host
   *     description: Sets the host's autoTmux terminal setting. Used by the "enable Auto-Tmux" action shown when a persisted session expires. Needs edit access to the host.
   *     tags:
   *       - Terminal
   *     parameters:
   *       - in: path
   *         name: hostId
   *         required: true
   *         schema:
   *           type: integer
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               enabled:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: Saved.
   *       400:
   *         description: Invalid host id or value.
   *       403:
   *         description: No edit access to the host.
   */
  router.put("/hosts/:hostId/auto-tmux", json, async (req, res) => {
    const hostId = Number(req.params.hostId);
    const enabled = (req.body ?? {}).enabled;
    if (!Number.isInteger(hostId) || typeof enabled !== "boolean") {
      return res.status(400).json({ error: "Invalid host or value" });
    }
    try {
      const access = await ctx.hosts.checkAccess(hostId, "edit");
      if (!access.hasAccess) {
        return res.status(403).json({ error: "Access denied to host" });
      }
      await ctx.settings.setHost(hostId, HOST_KEYS.autoTmux, enabled);
      res.json({ success: true, autoTmux: enabled });
    } catch (err) {
      log.error("Failed to update auto tmux", err);
      res.status(500).json({ error: "Failed to update auto tmux" });
    }
  });
}
