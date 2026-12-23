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
import { cleanProgramMessage } from "../../../types/ssh-terminal/program-message.js";

const WATCH_RULE_NAME_MAX = 120;
const WATCH_ALERTS_PER_MINUTE = 30;
const PROGRAM_MESSAGES_PER_MINUTE = 10;
const LONGEST_COMMAND_MS = 365 * 24 * 60 * 60 * 1000;

/** A user's browser sends these, so a runaway rule can't flood their channels. */
function perMinute(limit: number): (userId: string) => boolean {
  const times = new Map<string, number[]>();
  return (userId) => {
    const now = Date.now();
    const recent = (times.get(userId) ?? []).filter((at) => now - at < 60_000);
    const allowed = recent.length < limit;
    if (allowed) recent.push(now);
    times.set(userId, recent);
    return allowed;
  };
}

const allowWatchAlert = perMinute(WATCH_ALERTS_PER_MINUTE);
const allowProgramMessage = perMinute(PROGRAM_MESSAGES_PER_MINUTE);

/** How a watched command ended, or null when the body holds nothing usable. */
function readCommand(
  value: unknown,
): { exit: number | null; ms: number } | null {
  const { exit, ms } = (value ?? {}) as { exit?: unknown; ms?: unknown };
  if (typeof ms !== "number" || !(ms >= 0 && ms <= LONGEST_COMMAND_MS)) {
    return null;
  }
  return { exit: Number.isInteger(exit) ? (exit as number) : null, ms };
}

function describeCommand({ exit, ms }: { exit: number | null; ms: number }) {
  const seconds = Math.floor(ms / 1000);
  const time =
    seconds < 60
      ? `${seconds} seconds`
      : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
  if (exit === null) return `The command ended after ${time}`;
  return exit === 0
    ? `The command finished after ${time}`
    : `The command failed with exit code ${exit} after ${time}`;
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
      for (const key of [
        ...TERMINAL_APPEARANCE_KEYS,
        HOST_KEYS.shellIntegration,
        HOST_KEYS.programNotifications,
      ]) {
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
   *               command:
   *                 type: object
   *                 description: How the command ended, for a rule about commands.
   *                 properties:
   *                   exit:
   *                     type: integer
   *                     nullable: true
   *                   ms:
   *                     type: number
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
    const body = (req.body ?? {}) as Record<string, unknown>;
    const { hostId, rule } = body;
    const command = readCommand(body.command);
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
        ...(command ? { body: describeCommand(command) } : {}),
        // A warning would show a second message in the app, which has its own.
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
   * /plugin-api/ssh-terminal/program-message:
   *   post:
   *     summary: Pass on a message a program in the caller's terminal sent
   *     description: Sends the caller a notification with the text a program asked to show (OSC 9, 99 or 777), always under the host's name. The text is made plain and cut to 200 characters. Needs connect access to the host, does nothing when the host has messages from programs turned off, and allows a limited number a minute.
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
   *               text:
   *                 type: string
   *     responses:
   *       200:
   *         description: Sent, or left out because the host has it turned off.
   *       400:
   *         description: Invalid host or text.
   *       401:
   *         description: Not signed in.
   *       403:
   *         description: No connect access to the host.
   *       429:
   *         description: Too many messages this minute.
   */
  router.post("/program-message", json, async (req, res) => {
    const userId = ctx.currentActor();
    if (!userId) return res.status(401).json({ error: "Sign in first" });
    const { hostId, text } = (req.body ?? {}) as Record<string, unknown>;
    const message = typeof text === "string" ? cleanProgramMessage(text) : "";
    if (!Number.isInteger(hostId) || !message) {
      return res.status(400).json({ error: "Invalid host or text" });
    }
    try {
      const id = hostId as number;
      const access = await ctx.hosts.checkAccess(id, "connect");
      if (!access.hasAccess) {
        return res.status(403).json({ error: "Access denied to host" });
      }
      const on = await ctx.settings.getHost(id, HOST_KEYS.programNotifications);
      if (on === false) return res.json({ success: true, sent: false });
      if (!allowProgramMessage(userId)) {
        return res.status(429).json({ error: "Too many messages" });
      }
      const host = await ctx.hosts.get(id).catch(() => null);
      const hostName = host?.name || host?.ip || `#${id}`;
      await ctx.notify.send({
        title: `Message from ${hostName}`,
        body: message,
        severity: "info",
        category: "ssh-terminal.program_message",
        audience: { userId },
        context: { hostId: id, hostName },
      });
      res.json({ success: true, sent: true });
    } catch (err) {
      log.error("Failed to pass on a program's message", err);
      res.status(500).json({ error: "Failed to send the message" });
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
