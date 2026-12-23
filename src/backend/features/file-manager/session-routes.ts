import type { Express } from "express";
import type { FeatureContext } from "../types.js";

import type { SessionStore } from "./session-store.js";

export function registerSessionRoutes(
  app: Express,
  ctx: FeatureContext,
  store: SessionStore,
): void {
  const {
    sshSessions,
    cleanupSession,
    scheduleSessionCleanup,
    verifySessionOwnership,
  } = store;
  /**
   * @openapi
   * /plugin-api/file-manager/disconnect:
   *   post:
   *     summary: Disconnect from SSH
   *     tags:
   *       - File Manager
   *     responses:
   *       200:
   *         description: SSH connection disconnected.
   */
  app.post("/disconnect", (req, res) => {
    const { sessionId } = req.body;
    const userId = ctx.currentActor();
    const session = sshSessions[sessionId];
    if (session && (!userId || !verifySessionOwnership(session, userId))) {
      return res.status(403).json({ error: "Session access denied" });
    }
    cleanupSession(sessionId);
    res.json({ status: "success", message: "SSH connection disconnected" });
  });

  /**
   * @openapi
   * /plugin-api/file-manager/sudo-password:
   *   post:
   *     summary: Set sudo password for session
   *     tags:
   *       - File Manager
   *     responses:
   *       200:
   *         description: Sudo password set successfully.
   *       400:
   *         description: Invalid session.
   */
  app.post("/sudo-password", (req, res) => {
    const { sessionId, password } = req.body;
    const userId = ctx.currentActor();
    const session = sshSessions[sessionId];
    if (!session || !session.isConnected) {
      return res.status(400).json({ error: "Invalid or disconnected session" });
    }
    if (!userId || !verifySessionOwnership(session, userId)) {
      return res.status(403).json({ error: "Session access denied" });
    }
    session.sudoPassword = password;
    session.lastActive = Date.now();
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
    const sessionId = req.query.sessionId as string;
    const userId = ctx.currentActor();
    const session = sshSessions[sessionId];
    if (session && (!userId || !verifySessionOwnership(session, userId))) {
      return res.status(403).json({ error: "Session access denied" });
    }
    res.json({ status: "success", connected: !!session?.isConnected });
  });

  /**
   * @openapi
   * /plugin-api/file-manager/keepalive:
   *   post:
   *     summary: Keep SSH session alive
   *     tags:
   *       - File Manager
   *     responses:
   *       200:
   *         description: Session keepalive successful.
   *       400:
   *         description: Session ID is required or session not found.
   */
  app.post("/keepalive", async (req, res) => {
    const { sessionId } = req.body;
    const userId = ctx.currentActor();

    if (!sessionId) {
      return res.status(400).json({ error: "Session ID is required" });
    }
    const session = sshSessions[sessionId];
    if (!session || !session.isConnected) {
      return res.status(400).json({
        error: "SSH session not found or not connected",
        connected: false,
      });
    }
    if (!userId || !verifySessionOwnership(session, userId)) {
      return res.status(403).json({ error: "Session access denied" });
    }

    session.lastActive = Date.now();
    scheduleSessionCleanup(sessionId);

    if (session.sftp && !session.sftpPending) {
      try {
        await new Promise<void>((resolve, reject) => {
          session.sftp!.stat("/", (err) => (err ? reject(err) : resolve()));
        });
      } catch {
        session.sftp = undefined;
      }
    }

    res.json({
      status: "success",
      connected: true,
      message: "Session keepalive successful",
      lastActive: session.lastActive,
    });
  });
}
