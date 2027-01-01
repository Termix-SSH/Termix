import type { Express } from "express";
import type { FeatureContext } from "../types.js";

import { openSession } from "./open-session.js";
import { ensureSessionAlive } from "./session.js";
import type { SessionStore } from "./session-store.js";

export function registerSessionRoutes(
  app: Express,
  ctx: FeatureContext,
  store: SessionStore,
): void {
  const { sshSessions, closeSession, keepSession } = store;
  /**
   * @openapi
   * /plugin-api/file-manager/disconnect:
   *   post:
   *     summary: Disconnect from SSH
   *     tags:
   *       - File Manager
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [sessionId]
   *             properties:
   *               sessionId:
   *                 type: string
   *     responses:
   *       200:
   *         description: SSH connection disconnected.
   */
  app.post("/disconnect", (req, res) => {
    const session = sshSessions.get(ctx.currentActor(), req.body.sessionId);
    if (session) closeSession(session);
    res.json({ status: "success", message: "SSH connection disconnected" });
  });

  /**
   * @openapi
   * /plugin-api/file-manager/sudo-password:
   *   post:
   *     summary: Set sudo password for session
   *     tags:
   *       - File Manager
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [sessionId, password]
   *             properties:
   *               sessionId:
   *                 type: string
   *               password:
   *                 type: string
   *     responses:
   *       200:
   *         description: Sudo password set successfully.
   *       400:
   *         description: Invalid session.
   */
  app.post("/sudo-password", (req, res) => {
    const session = openSession(
      { ctx, ...store },
      req.body.sessionId,
      res,
      "Invalid or disconnected session",
    );
    if (!session) return;
    session.sudoPassword = req.body.password;
    res.json({ status: "success", message: "Sudo password set" });
  });

  /**
   * @openapi
   * /plugin-api/file-manager/status:
   *   get:
   *     summary: Get SSH connection status
   *     tags:
   *       - File Manager
   *     parameters:
   *       - in: query
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: SSH connection status.
   */
  app.get("/status", (req, res) => {
    const session = sshSessions.get(ctx.currentActor(), req.query.sessionId);
    res.json({ status: "success", connected: !!session?.isConnected });
  });

  /**
   * @openapi
   * /plugin-api/file-manager/keepalive:
   *   post:
   *     summary: Keep SSH session alive
   *     tags:
   *       - File Manager
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [sessionId]
   *             properties:
   *               sessionId:
   *                 type: string
   *     responses:
   *       200:
   *         description: Session keepalive successful.
   *       400:
   *         description: Session ID is required or session not found.
   */
  app.post("/keepalive", async (req, res) => {
    const { sessionId } = req.body;
    if (!sessionId) {
      return res.status(400).json({ error: "Session ID is required" });
    }
    const session = sshSessions.get(ctx.currentActor(), sessionId);
    if (!session || !session.isConnected) {
      return res.status(400).json({
        error: "SSH session not found or not connected",
        connected: false,
      });
    }

    session.lastActive = Date.now();
    keepSession(session);

    try {
      // A host without SFTP has nothing to ask.
      if (session.sftp) await ensureSessionAlive(session);
    } catch {
      return res
        .status(400)
        .json({ error: "SSH connection was lost", connected: false });
    }

    res.json({
      status: "success",
      connected: true,
      message: "Session keepalive successful",
      lastActive: session.lastActive,
    });
  });
}
