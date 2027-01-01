import type { Response } from "express";
import { typedAddress } from "../../../hosts/typed-address.js";
import type { PluginProtocolTarget } from "../../../plugins/sdk/backend.js";
import { isRecord } from "../../../utils/values.js";
import { openRemote } from "./remote.js";
import { refuse, type RemoteRoutes } from "./sessions.js";
import {
  message,
  type RemoteFs,
  type RemoteLogin,
  type RemoteProtocol,
  type SessionProtocol,
} from "./types.js";

function loginOf(target: PluginProtocolTarget): RemoteLogin {
  const { authType, username, password } = target.auth;
  const none = authType === "none";
  return {
    host: target.host.ip,
    username: none ? "" : (username ?? ""),
    password: none ? "" : (password ?? ""),
  };
}

function fieldsOf(value: unknown): Record<string, string> {
  const fields: Record<string, string> = {};
  if (isRecord(value)) {
    for (const [key, entry] of Object.entries(value)) {
      if (typeof entry === "string") fields[key] = entry;
    }
  }
  return fields;
}

/** Opening, checking and closing a session. */
export function registerConnectRoutes<S>(
  { app, ctx, at, label, sessions }: RemoteRoutes,
  protocol: RemoteProtocol<S> | SessionProtocol,
): void {
  // Null for a session protocol, which has no host settings or address.
  const saved = "openSession" in protocol ? null : protocol;

  const connected = (
    res: Response,
    sessionId: string,
    fs: RemoteFs,
    hostId: number,
  ) => {
    sessions.add(sessionId, ctx.currentActor()!, fs, hostId);
    res.json({ success: true, message: `${label} connected` });
  };

  const incomplete = (res: Response) =>
    void res
      .status(400)
      .json({ error: `Missing ${label} connection parameters` });

  if (saved) {
    ctx.hosts.status.registerPort(saved.id, async (hostId) =>
      saved.port(await saved.readSettings(ctx, hostId)),
    );
  }

  /**
   * @openapi
   * /plugin-api/file-manager/{protocol}/connect:
   *   post:
   *     summary: Open an FTP, WebDAV, SMB or container files session
   *     tags:
   *       - File Manager
   *     parameters:
   *       - in: path
   *         name: protocol
   *         required: true
   *         schema:
   *           type: string
   *           enum: [ftp, webdav, smb, container]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [sessionId]
   *             properties:
   *               sessionId: { type: string }
   *               hostId: { type: integer, description: A saved host. }
   *               quick:
   *                 type: object
   *                 description: A Quick Connect address that is never saved, used instead of hostId.
   *                 properties:
   *                   ip: { type: string }
   *                   port: { type: integer }
   *                   username: { type: string }
   *                   password: { type: string }
   *                   fields:
   *                     type: object
   *                     description: "Protocol options, like share, domain, path, https, secure and allowSelfSigned. For container: dockerSessionId, kind (container, volume or image) and target."
   *                     additionalProperties: { type: string }
   *     responses:
   *       200: { description: Connected. }
   *       400: { description: Missing or invalid parameters, or a Quick Connect address that may not be reached. }
   *       401: { description: Authentication required. }
   *       403: { description: No access to the saved host or the container session. }
   *       404: { description: No such host. }
   *       500: { description: The saved host could not be read. }
   *       422: { description: Refused by a limit in Termix, or the server took too long. The error says which. }
   *       502: { description: The server refused the connection or the login. }
   */
  app.post(at("/connect"), async (req, res) => {
    if (!ctx.currentActor()) {
      return void res.status(401).json({ error: "Authentication required" });
    }
    const { sessionId, hostId, quick } = req.body ?? {};
    if (typeof sessionId !== "string" || !sessionId) return incomplete(res);
    if (isRecord(quick)) {
      return "openSession" in protocol
        ? connectSession(res, protocol, sessionId, quick)
        : connectQuick(res, protocol, sessionId, quick);
    }
    if (!saved || !Number.isInteger(Number(hostId))) return incomplete(res);
    return connectHost(res, saved, sessionId, Number(hostId));
  });

  async function connectHost(
    res: Response,
    from: RemoteProtocol<S>,
    sessionId: string,
    hostId: number,
  ): Promise<void> {
    let target;
    try {
      target = await ctx.credentials.resolveHostProtocol(hostId, from.id);
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === "access-denied" || code === "access-required") {
        const body = (error as { toJSON?: () => unknown }).toJSON?.();
        res
          .status(403)
          .json(body ?? { error: message(error, "Access denied") });
      } else res.status(500).json({});
      return;
    }
    if (!target) return void res.status(404).json({ error: "Host not found" });
    try {
      const settings = await from.readSettings(ctx, hostId);
      const fs = await openRemote(from.id, loginOf(target), settings);
      connected(res, sessionId, fs, hostId);
    } catch (error) {
      refuse(res, error, 502);
    }
  }

  async function connectSession(
    res: Response,
    from: SessionProtocol,
    sessionId: string,
    quick: Record<string, unknown>,
  ): Promise<void> {
    try {
      const { fs, hostId } = await from.openSession(fieldsOf(quick.fields));
      connected(res, sessionId, fs, hostId);
    } catch (error) {
      const { status, body } = error as { status?: number; body?: unknown };
      if (status === 403) res.status(403).json(body ?? {});
      else refuse(res, error, 502);
    }
  }

  /** A Quick Connect address: never saved, the login comes from the body. */
  async function connectQuick(
    res: Response,
    to: RemoteProtocol<S>,
    sessionId: string,
    quick: Record<string, unknown>,
  ): Promise<void> {
    const ip = typeof quick.ip === "string" ? quick.ip.trim() : "";
    const port = Number(quick.port);
    const validPort = Number.isInteger(port) && port > 0 && port < 65536;
    if (!ip || (quick.port !== undefined && !validPort)) return incomplete(res);
    const host = await typedAddress(ip);
    if (!host) {
      return void res
        .status(400)
        .json({ error: "Quick Connect cannot reach this address" });
    }
    const username = typeof quick.username === "string" ? quick.username : "";
    const password =
      username && typeof quick.password === "string" ? quick.password : "";
    try {
      const settings = to.quickSettings(
        fieldsOf(quick.fields),
        validPort ? port : null,
        ip.replace(/^\[|\]$/g, ""),
      );
      const login = { host, username, password };
      connected(res, sessionId, await openRemote(to.id, login, settings), 0);
    } catch (error) {
      refuse(res, error, 502);
    }
  }

  app.post(at("/disconnect"), (req, res) => {
    const session = sessions.find(req.body?.sessionId);
    if (session) sessions.close(session);
    res.json({
      status: "success",
      message: `${label} connection disconnected`,
    });
  });

  app.get(at("/status"), (req, res) => {
    const connected = !!sessions.find(req.query.sessionId);
    res.json({ status: "success", connected });
  });

  app.post(at("/keepalive"), async (req, res) => {
    const session = sessions.require(req.body?.sessionId, res);
    if (!session) return;
    try {
      await sessions.use(session, (fs) => fs.ping());
      res.json({ status: "success", connected: true });
    } catch {
      sessions.close(session);
      res
        .status(400)
        .json({ error: `${label} session lost`, connected: false });
    }
  });
}
