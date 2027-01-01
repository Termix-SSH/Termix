import type { Express, Request, Response } from "express";
import { createLogger } from "../shared/logger.js";
import type { FeatureContext } from "../types.js";
import type { PendingTOTPSession } from "./session.js";
import type { SessionStore } from "./session-store.js";
import { endQuietly } from "../../utils/end-quietly.js";

const CODE_TIMEOUT_MS = 3 * 60_000;
const BROWSER_TIMEOUT_MS = 5 * 60_000;
const ANSWER_TIMEOUT_MS = 60_000;

/** Finish a login that waits for a code or for a sign-in in the browser. */
export function registerConnectAnswerRoutes(
  app: Express,
  ctx: FeatureContext,
  { pendingTOTPSessions, addSession }: SessionStore,
): void {
  const fileLogger = createLogger(ctx.log);

  /** The caller's own waiting login, or an answer. `what` starts the texts. */
  function waitingLogin(
    res: Response,
    sessionId: string,
    what: string,
    maxAgeMs: number,
  ): PendingTOTPSession | null {
    const login = pendingTOTPSessions.get(ctx.currentActor(), sessionId);
    if (!login) {
      res
        .status(404)
        .json({ error: `${what} session expired. Please reconnect.` });
      return null;
    }
    if (Date.now() - login.createdAt > maxAgeMs) {
      pendingTOTPSessions.drop(login);
      endQuietly(login.client);
      res
        .status(408)
        .json({ error: `${what} session timeout. Please reconnect.` });
      return null;
    }
    return login;
  }

  /** Sends the answers to the host and waits for its yes or no. */
  function finishLogin(
    req: Request,
    res: Response,
    login: PendingTOTPSession,
    responses: string[],
    texts: { ok: string; refused: string; timeout: string },
  ): void {
    const { sessionId, client } = login;
    const settle = () => {
      clearTimeout(timer);
      client.off("ready", onReady);
      client.off("error", onError);
      pendingTOTPSessions.drop(login);
    };
    const onReady = () => {
      settle();
      addSession(req, sessionId, {
        client,
        userId: login.userId,
        ip: login.ip,
        port: login.port,
        hostId: login.hostId,
        username: login.username,
        sudoPassword: login.sudoPassword,
        scpLegacy: login.scpLegacy,
      });
      res.json({ status: "success", message: texts.ok });
    };
    const onError = (error: Error) => {
      settle();
      fileLogger.error(texts.refused, {
        operation: "file_connect_answer",
        sessionId,
        userId: login.userId,
        error: error.message,
      });
      res.status(401).json({ status: "error", message: texts.refused });
    };
    const timer = setTimeout(() => {
      settle();
      endQuietly(client);
      res.status(408).json({ error: texts.timeout });
    }, ANSWER_TIMEOUT_MS);
    client.once("ready", onReady);
    client.once("error", onError);
    login.finish(responses);
  }

  /**
   * @openapi
   * /plugin-api/file-manager/connect-totp:
   *   post:
   *     summary: Verify TOTP and complete connection
   *     description: Verifies the TOTP code and completes the SSH connection for file manager.
   *     tags:
   *       - File Manager
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [sessionId, totpCode]
   *             properties:
   *               sessionId:
   *                 type: string
   *               totpCode:
   *                 type: string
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
  app.post("/connect-totp", (req, res) => {
    const { sessionId, totpCode } = req.body;
    if (!ctx.currentActor()) {
      return res.status(401).json({ error: "Authentication required" });
    }
    if (!sessionId || !totpCode) {
      return res
        .status(400)
        .json({ error: "Session ID and TOTP code required" });
    }
    const login = waitingLogin(res, sessionId, "TOTP", CODE_TIMEOUT_MS);
    if (!login) return;

    const responses = (login.prompts || []).map((p, index) => {
      if (index === login.totpPromptIndex) return totpCode;
      if (/password/i.test(p.prompt) && login.resolvedPassword) {
        return login.resolvedPassword;
      }
      return "";
    });
    finishLogin(req, res, login, responses, {
      ok: "TOTP verified, SSH connection established",
      refused: "Invalid TOTP code",
      timeout: "TOTP verification timeout",
    });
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
  app.post("/connect-browser-sign-in", (req, res) => {
    const { sessionId } = req.body;
    if (!ctx.currentActor()) {
      return res.status(401).json({ error: "Authentication required" });
    }
    if (!sessionId) {
      return res.status(400).json({ error: "Session ID required" });
    }
    const login = waitingLogin(res, sessionId, "Sign-in", BROWSER_TIMEOUT_MS);
    if (!login) return;
    if (!login.isBrowserSignIn) {
      return res
        .status(400)
        .json({ error: "Session is not waiting for a browser sign-in" });
    }
    finishLogin(req, res, login, [""], {
      ok: "Signed in, SSH connection established",
      refused: "Sign-in failed",
      timeout: "Sign-in verification timeout",
    });
  });
}
