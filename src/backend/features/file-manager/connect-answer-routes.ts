import type { Express } from "express";
import { createFileLogger } from "./host-identity.js";
import { ChannelOpenSerializer, getSessionSftp } from "./session.js";
import type { FeatureContext } from "../types.js";

import type { SessionStore } from "./session-store.js";

/** Finish a login that waits for a code or for a sign-in in the browser. */
export function registerConnectAnswerRoutes(
  app: Express,
  ctx: FeatureContext,
  store: SessionStore,
): void {
  const {
    sshSessions,
    pendingTOTPSessions,
    scheduleSessionCleanup,
    logFileManagerActivity,
  } = store;
  const fileLogger = createFileLogger(ctx.log);
  /**
   * @openapi
   * /plugin-api/file-manager/connect-totp:
   *   post:
   *     summary: Verify TOTP and complete connection
   *     description: Verifies the TOTP code and completes the SSH connection for file manager.
   *     tags:
   *       - File Manager
   *     responses:
   *       200:
   *         description: TOTP verified, SSH connection established.
   *       400:
   *         description: Session ID and TOTP code required.
   *       401:
   *         description: Invalid TOTP code or authentication required.
   *       404:
   *         description: TOTP session expired.
   *       408:
   *         description: TOTP session timeout.
   */
  app.post("/connect-totp", async (req, res) => {
    const { sessionId, totpCode } = req.body;
    const userId = ctx.currentActor();

    if (!userId) {
      fileLogger.error("TOTP verification rejected: no authenticated user", {
        operation: "file_totp_auth",
        sessionId,
      });
      return res.status(401).json({ error: "Authentication required" });
    }
    if (!sessionId || !totpCode) {
      return res
        .status(400)
        .json({ error: "Session ID and TOTP code required" });
    }

    const session = pendingTOTPSessions[sessionId];
    if (!session) {
      fileLogger.warn("TOTP session not found or expired", {
        operation: "file_totp_verify",
        sessionId,
        userId,
      });
      return res
        .status(404)
        .json({ error: "TOTP session expired. Please reconnect." });
    }
    if (session.userId !== userId) {
      return res.status(403).json({ error: "Session access denied" });
    }

    if (Date.now() - session.createdAt > 180000) {
      delete pendingTOTPSessions[sessionId];
      try {
        session.client.end();
      } catch {
        // expected
      }
      return res
        .status(408)
        .json({ error: "TOTP session timeout. Please reconnect." });
    }

    const responses = (session.prompts || []).map((p, index) => {
      if (index === session.totpPromptIndex) return totpCode;
      if (/password/i.test(p.prompt) && session.resolvedPassword) {
        return session.resolvedPassword;
      }
      return "";
    });

    let responseSent = false;

    session.client.once("ready", () => {
      if (responseSent) return;
      responseSent = true;
      clearTimeout(responseTimeout);
      delete pendingTOTPSessions[sessionId];

      setTimeout(() => {
        sshSessions[sessionId] = {
          client: session.client,
          isConnected: true,
          lastActive: Date.now(),
          activeOperations: 0,
          channelOpener: new ChannelOpenSerializer(),
          userId,
          ip: session.ip,
          port: session.port,
          hostId: session.hostId,
          username: session.username,
          sudoPassword: session.sudoPassword,
          scpLegacy: session.scpLegacy,
        };
        scheduleSessionCleanup(sessionId);
        // Open SFTP now so the first listing does not pay for it; fallbacks stay lazy.
        void getSessionSftp(sshSessions[sessionId]).catch(() => {});

        res.json({
          status: "success",
          message: "TOTP verified, SSH connection established",
        });

        if (session.hostId && session.userId) {
          void logFileManagerActivity(
            session.hostId,
            session.userId,
            session.username ?? "",
            session.ip ?? "",
            session.port ?? 22,
          );
        }
      }, 200);
    });

    session.client.once("error", (err) => {
      if (responseSent) return;
      responseSent = true;
      clearTimeout(responseTimeout);
      delete pendingTOTPSessions[sessionId];
      fileLogger.error("TOTP verification failed", {
        operation: "file_totp_verify",
        sessionId,
        userId,
        error: err.message,
      });
      res.status(401).json({ status: "error", message: "Invalid TOTP code" });
    });

    const responseTimeout = setTimeout(() => {
      if (!responseSent) {
        responseSent = true;
        delete pendingTOTPSessions[sessionId];
        try {
          session.client.end();
        } catch {
          // expected
        }
        res.status(408).json({ error: "TOTP verification timeout" });
      }
    }, 60000);

    session.finish(responses);
  });

  /**
   * @openapi
   * /plugin-api/file-manager/connect-browser-sign-in:
   *   post:
   *     summary: Continue after a browser sign-in
   *     description: Answers the parked keyboard-interactive round once the user finished signing in in the browser (an SSH gateway's approval, for example).
   *     tags:
   *       - File Manager
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required:
   *               - sessionId
   *             properties:
   *               sessionId:
   *                 type: string
   *     responses:
   *       200:
   *         description: Signed in, SSH connection established.
   *       401:
   *         description: Authentication failed or unauthorized.
   *       404:
   *         description: Sign-in session expired.
   *       408:
   *         description: Sign-in session timeout.
   */
  app.post("/connect-browser-sign-in", async (req, res) => {
    const { sessionId } = req.body;
    const userId = ctx.currentActor();

    if (!userId) {
      return res.status(401).json({ error: "Authentication required" });
    }
    if (!sessionId) {
      return res.status(400).json({ error: "Session ID required" });
    }

    const session = pendingTOTPSessions[sessionId];
    if (!session) {
      return res
        .status(404)
        .json({ error: "Sign-in session expired. Please reconnect." });
    }
    if (session.userId !== userId) {
      return res.status(403).json({ error: "Session access denied" });
    }
    if (!session.isBrowserSignIn) {
      return res
        .status(400)
        .json({ error: "Session is not waiting for a browser sign-in" });
    }
    if (Date.now() - session.createdAt > 300000) {
      delete pendingTOTPSessions[sessionId];
      try {
        session.client.end();
      } catch {
        // expected
      }
      return res
        .status(408)
        .json({ error: "Sign-in session timeout. Please reconnect." });
    }

    let responseSent = false;
    const responseTimeout = setTimeout(() => {
      if (!responseSent) {
        responseSent = true;
        delete pendingTOTPSessions[sessionId];
        try {
          session.client.end();
        } catch {
          // expected
        }
        res.status(408).json({ error: "Sign-in verification timeout" });
      }
    }, 60000);

    session.client.once("ready", () => {
      if (responseSent) return;
      responseSent = true;
      clearTimeout(responseTimeout);
      delete pendingTOTPSessions[sessionId];

      setTimeout(() => {
        sshSessions[sessionId] = {
          client: session.client,
          isConnected: true,
          lastActive: Date.now(),
          activeOperations: 0,
          channelOpener: new ChannelOpenSerializer(),
          userId,
          ip: session.ip,
          port: session.port,
          hostId: session.hostId,
          username: session.username,
          sudoPassword: session.sudoPassword,
          scpLegacy: session.scpLegacy,
        };
        scheduleSessionCleanup(sessionId);
        // Open SFTP now so the first listing does not pay for it; fallbacks stay lazy.
        void getSessionSftp(sshSessions[sessionId]).catch(() => {});

        res.json({
          status: "success",
          message: "Signed in, SSH connection established",
        });

        if (session.hostId && session.userId) {
          void logFileManagerActivity(
            session.hostId,
            session.userId,
            session.username ?? "",
            session.ip ?? "",
            session.port ?? 22,
          );
        }
      }, 200);
    });

    session.client.once("error", () => {
      if (responseSent) return;
      responseSent = true;
      clearTimeout(responseTimeout);
      delete pendingTOTPSessions[sessionId];
      res.status(401).json({ status: "error", message: "Sign-in failed" });
    });

    session.finish([""]);
  });
}
