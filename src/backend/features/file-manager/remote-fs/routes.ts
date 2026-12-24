import { isUtf8 } from "node:buffer";
import { PassThrough, Readable } from "node:stream";
import type { Express, Request, Response } from "express";
import type { PluginProtocolTarget } from "../../../plugins/sdk/backend.js";
import { detectBinary, getMimeType } from "../utils.js";
import { trackDownload } from "../download-job.js";
import { contentDisposition } from "../download-routes.js";
import {
  receiveUpload,
  type StreamedFile,
} from "../../../http/streamed-upload.js";
import { ExpiringMap } from "../../../utils/expiring-map.js";
import { typedAddress } from "../../../hosts/typed-address.js";
import { RemoteStopError } from "./limits.js";
import { openRemote } from "./remote.js";
import {
  joinPath,
  message,
  parentOf,
  type RemoteFs,
  type RemoteLogin,
  type RemoteProtocol,
  type SessionProtocol,
} from "./types.js";
import type { FeatureContext } from "../../types.js";
import { followBySize } from "../follow.js";
import {
  findBytes,
  findParams,
  rangeParams,
  readRange,
  type ByteSource,
} from "../hex.js";
import { allowedOnHost } from "../host-access.js";
import { cleanRoot, searchByWalking, searchProblem } from "../search.js";
import { HostTasks } from "../tasks.js";
import { speedLimits, transferIdOf } from "../speed-limit.js";
import { isRecord } from "../../../utils/values.js";

const IDLE_MS = 30 * 60 * 1000;
const FOLLOW_INTERVAL_MS = 3000;
const MAX_READ_BYTES = 10 * 1024 * 1024;

interface Session {
  fs: RemoteFs;
  userId: string;
  hostId: number;
  isConnected: boolean;
  timeout?: NodeJS.Timeout;
  tail: Promise<unknown>;
}

/**
 * The File Manager routes for a protocol other than SFTP, under /<id>/. They
 * answer like the SFTP routes, so the browser only changes the prefix.
 */
export function registerRemoteRoutes<S>(
  app: Express,
  ctx: FeatureContext,
  protocol: RemoteProtocol<S> | SessionProtocol,
  tasks: HostTasks = new HostTasks(),
): void {
  // Null for a session protocol, which has no host settings or address.
  const saved = "openSession" in protocol ? null : protocol;
  const at = (path: string) => `/${protocol.id}${path}`;
  const label = protocol.label;
  // No prototype, so an id like "__proto__" is only ever a missing key.
  const sessions: Record<string, Session> = Object.create(null);

  function close(sessionId: string): void {
    const session = sessions[sessionId];
    if (!session) return;
    clearTimeout(session.timeout);
    session.isConnected = false;
    try {
      session.fs.close();
    } catch {
      // expected
    }
    delete sessions[sessionId];
  }

  function touch(sessionId: string): void {
    const session = sessions[sessionId];
    if (!session) return;
    clearTimeout(session.timeout);
    session.timeout = setTimeout(() => close(sessionId), IDLE_MS);
  }

  ctx.disposables.add(() => {
    for (const id of Object.keys(sessions)) close(id);
  });

  /** One call at a time per session, since the clients are not concurrent. */
  function run<T>(session: Session, work: (fs: RemoteFs) => Promise<T>) {
    const next = session.tail.then(
      () => work(session.fs),
      () => work(session.fs),
    );
    session.tail = next.catch(() => {});
    return next;
  }

  function owned(
    req: Request,
    res: Response,
    source: "query" | "body" = "body",
  ) {
    const userId = ctx.currentActor();
    const raw = source === "query" ? req.query.sessionId : req.body?.sessionId;
    const sessionId = typeof raw === "string" ? raw : "";
    if (!userId) {
      res.status(401).json({ error: "Authentication required" });
      return null;
    }
    if (!sessionId) {
      res.status(400).json({ error: "Session ID is required" });
      return null;
    }
    const session = sessions[sessionId];
    if (!session?.isConnected || session.fs.closed) {
      if (session) close(sessionId);
      res.status(400).json({ error: `${label} connection not established` });
      return null;
    }
    if (session.userId !== userId) {
      res.status(403).json({ error: "Session access denied" });
      return null;
    }
    touch(sessionId);
    return { session, sessionId, userId };
  }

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
   *       422: { description: Refused by a limit in Termix, or the server took too long. The error says which. }
   *       502: { description: The server refused the connection or the login. }
   */
  app.post(at("/connect"), async (req, res) => {
    const userId = ctx.currentActor();
    const { sessionId, hostId, quick } = req.body ?? {};
    if (!userId)
      return res.status(401).json({ error: "Authentication required" });
    if (typeof sessionId === "string" && sessionId && isRecord(quick)) {
      return saved
        ? connectQuick(res, userId, sessionId, quick)
        : connectSession(res, userId, sessionId, quick);
    }
    if (
      !saved ||
      typeof sessionId !== "string" ||
      !sessionId ||
      !Number.isInteger(Number(hostId))
    ) {
      return res
        .status(400)
        .json({ error: `Missing ${label} connection parameters` });
    }
    const existing = sessions[sessionId];
    if (existing && existing.userId !== userId) {
      return res.status(403).json({ error: "Session access denied" });
    }
    close(sessionId);

    let target;
    try {
      target = await ctx.credentials.resolveHostProtocol(
        Number(hostId),
        protocol.id,
      );
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === "access-denied" || code === "access-required") {
        const body = (error as { toJSON?: () => unknown }).toJSON?.();
        return res
          .status(403)
          .json(body ?? { error: message(error, "Access denied") });
      }
      return res.status(500).json({});
    }
    if (!target) return res.status(404).json({ error: "Host not found" });

    let fs: RemoteFs;
    try {
      const settings = await saved.readSettings(ctx, Number(hostId));
      fs = await openRemote(saved.id, loginOf(target), settings);
    } catch (error) {
      return refuse(res, error, 502);
    }

    sessions[sessionId] = {
      fs,
      userId,
      hostId: Number(hostId),
      isConnected: true,
      tail: Promise.resolve(),
    };
    touch(sessionId);
    res.json({ success: true, message: `${label} connected` });
  });

  function fieldsOf(value: unknown): Record<string, string> {
    const fields: Record<string, string> = {};
    if (isRecord(value)) {
      for (const [key, entry] of Object.entries(value)) {
        if (typeof entry === "string") fields[key] = entry;
      }
    }
    return fields;
  }

  async function connectSession(
    res: Response,
    userId: string,
    sessionId: string,
    quick: Record<string, unknown>,
  ) {
    const existing = sessions[sessionId];
    if (existing && existing.userId !== userId) {
      return res.status(403).json({ error: "Session access denied" });
    }
    close(sessionId);
    let opened: { fs: RemoteFs; hostId: number };
    try {
      opened = await (protocol as SessionProtocol).openSession(
        fieldsOf(quick.fields),
      );
    } catch (error) {
      if ((error as { status?: number }).status === 403) {
        return res.status(403).json((error as { body?: unknown }).body ?? {});
      }
      return refuse(res, error, 502);
    }
    sessions[sessionId] = {
      fs: opened.fs,
      userId,
      hostId: opened.hostId,
      isConnected: true,
      tail: Promise.resolve(),
    };
    touch(sessionId);
    return res.json({ success: true, message: `${label} connected` });
  }

  /** A Quick Connect address: never saved, the login comes from the body. */
  async function connectQuick(
    res: Response,
    userId: string,
    sessionId: string,
    quick: Record<string, unknown>,
  ) {
    const existing = sessions[sessionId];
    if (existing && existing.userId !== userId) {
      return res.status(403).json({ error: "Session access denied" });
    }
    const ip = typeof quick.ip === "string" ? quick.ip.trim() : "";
    const port = Number(quick.port);
    const validPort = Number.isInteger(port) && port > 0 && port < 65536;
    if (!ip || (quick.port !== undefined && !validPort)) {
      return res
        .status(400)
        .json({ error: `Missing ${label} connection parameters` });
    }
    const address = await typedAddress(ip);
    if (!address) {
      return res
        .status(400)
        .json({ error: "Quick Connect cannot reach this address" });
    }
    close(sessionId);
    const username = typeof quick.username === "string" ? quick.username : "";
    const password = typeof quick.password === "string" ? quick.password : "";
    const fields = fieldsOf(quick.fields);
    const bare = ip.replace(/^\[|\]$/g, "");
    const target = {
      host: {
        id: 0,
        name: null,
        ip: address,
        port: validPort ? port : 0,
        ownerUserId: userId,
        jumpHosts: [],
      },
      shared: false,
      auth: {
        authType: username ? "direct" : "none",
        username,
        password,
        fields,
      },
    };
    let fs: RemoteFs;
    try {
      const settings = saved!.quickSettings(
        fields,
        validPort ? port : null,
        bare,
      );
      fs = await openRemote(protocol.id, loginOf(target), settings);
    } catch (error) {
      return refuse(res, error, 502);
    }
    sessions[sessionId] = {
      fs,
      userId,
      hostId: 0,
      isConnected: true,
      tail: Promise.resolve(),
    };
    touch(sessionId);
    return res.json({ success: true, message: `${label} connected` });
  }

  app.post(at("/disconnect"), (req, res) => {
    const userId = ctx.currentActor();
    const sessionId = req.body?.sessionId;
    const session = sessions[sessionId];
    if (session && session.userId !== userId) {
      return res.status(403).json({ error: "Session access denied" });
    }
    close(sessionId);
    res.json({
      status: "success",
      message: `${label} connection disconnected`,
    });
  });

  app.get(at("/status"), (req, res) => {
    const userId = ctx.currentActor();
    const session = sessions[req.query.sessionId as string];
    if (session && session.userId !== userId) {
      return res.status(403).json({ error: "Session access denied" });
    }
    res.json({
      status: "success",
      connected: !!session?.isConnected && !session.fs.closed,
    });
  });

  app.post(at("/keepalive"), async (req, res) => {
    const found = owned(req, res);
    if (!found) return;
    try {
      await run(found.session, (fs) => fs.ping());
      res.json({ status: "success", connected: true });
    } catch (error) {
      close(found.sessionId);
      res.status(400).json({
        error: message(error, `${label} session lost`),
        connected: false,
      });
    }
  });

  app.get(at("/listFiles"), async (req, res) => {
    const found = owned(req, res, "query");
    if (!found) return;
    try {
      const files = await run(found.session, async (fs) => {
        let dir = (req.query.path as string) || ".";
        if (dir === ".") dir = await fs.home();
        return { path: dir, files: await fs.list(dir) };
      });
      res.json(files);
    } catch (error) {
      refuse(res, error);
    }
  });

  app.get(at("/resolvePath"), async (req, res) => {
    const found = owned(req, res, "query");
    if (!found) return;
    const path = (req.query.path as string) || ".";
    try {
      const resolved = await run(found.session, async (fs) => {
        if (path === "." || path === "~") return fs.home();
        if (path.startsWith("~/")) {
          const home = await fs.home();
          return `${home.replace(/\/$/, "")}${path.slice(1)}`;
        }
        return path;
      });
      res.json({ resolvedPath: resolved });
    } catch (error) {
      refuse(res, error);
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/{protocol}/search:
   *   post:
   *     summary: Search names over FTP, WebDAV or SMB
   *     description: Lists one folder after another, since these protocols run no commands. Results are read with tasks/poll. Needs view access on a shared host.
   *     tags: [File Manager]
   *     parameters:
   *       - { in: path, name: protocol, required: true, schema: { type: string } }
   *     responses:
   *       200: { description: The id of the search task. }
   *       400: { description: Bad session, folder or search text. }
   *       403: { description: Session or host access denied. }
   */
  app.post(at("/search"), async (req, res) => {
    const found = owned(req, res);
    if (!found) return;
    const { session, sessionId, userId } = found;
    if (!(await allowedOnHost(ctx, session.hostId, "view", res))) return;
    const problem = searchProblem({ ...req.body, mode: "names" });
    if (problem) return res.status(400).json({ error: problem });
    const taskId = tasks.start(userId, sessionId, (task) =>
      searchByWalking(
        task,
        async (folder) => {
          touch(sessionId);
          return run(session, (fs) => fs.list(folder));
        },
        cleanRoot(req.body.path),
        req.body.query,
      ),
    );
    res.json({ taskId });
  });

  /**
   * @openapi
   * /plugin-api/file-manager/{protocol}/follow:
   *   post:
   *     summary: Follow a growing file over FTP, WebDAV or SMB
   *     description: Reads what was added each time the size changes. New text is read with tasks/poll. Needs view access on a shared host.
   *     tags: [File Manager]
   *     parameters:
   *       - { in: path, name: protocol, required: true, schema: { type: string } }
   *     responses:
   *       200: { description: The id of the follow task. }
   *       400: { description: Bad session or path. }
   *       403: { description: Session or host access denied. }
   */
  app.post(at("/follow"), async (req, res) => {
    const found = owned(req, res);
    if (!found) return;
    const { session, sessionId, userId } = found;
    if (!(await allowedOnHost(ctx, session.hostId, "view", res))) return;
    const file = req.body?.path;
    if (typeof file !== "string" || !file || file.includes("\0")) {
      return res.status(400).json({ error: "File path is required" });
    }
    const taskId = tasks.start(userId, sessionId, (task) =>
      followBySize(
        task,
        {
          size: () => run(session, (fs) => fs.size(file)),
          read: async (start, end) => {
            touch(sessionId);
            if (end <= start) return Buffer.alloc(0);
            const chunks: Buffer[] = [];
            const sink = new PassThrough();
            sink.on("data", (chunk: Buffer) => chunks.push(chunk));
            await run(session, (fs) => fs.downloadTo(sink, file, start));
            return Buffer.concat(chunks);
          },
        },
        FOLLOW_INTERVAL_MS,
      ),
    );
    res.json({ taskId });
  });

  /** A file on this server, read in parts for the hex view. */
  async function byteSource(
    session: Session,
    sessionId: string,
    path: string,
  ): Promise<ByteSource> {
    return {
      size: await run(session, (fs) => fs.size(path)),
      read: async (start, length) => {
        touch(sessionId);
        const data = await run(session, (fs) =>
          fs.readRange(path, start, length),
        );
        return Buffer.from(data);
      },
    };
  }

  /**
   * @openapi
   * /plugin-api/file-manager/{protocol}/readRange:
   *   get:
   *     summary: Read a part of a file over FTP, WebDAV or SMB
   *     description: Returns up to 256 KB from any offset for the hex view.
   *     tags: [File Manager]
   *     parameters:
   *       - { in: path, name: protocol, required: true, schema: { type: string } }
   *       - { in: query, name: sessionId, required: true, schema: { type: string } }
   *       - { in: query, name: path, required: true, schema: { type: string } }
   *       - { in: query, name: offset, required: true, schema: { type: integer } }
   *       - { in: query, name: length, required: true, schema: { type: integer } }
   *     responses:
   *       200: { description: "The file size and the bytes as base64." }
   *       400: { description: Bad session, path, offset or length. }
   *       403: { description: Session or host access denied. }
   */
  app.get(at("/readRange"), async (req, res) => {
    const found = owned(req, res, "query");
    if (!found) return;
    const { session, sessionId } = found;
    const range = rangeParams(req.query);
    const file = req.query.path;
    if (!range || typeof file !== "string" || !file || file.includes("\0")) {
      return res
        .status(400)
        .json({ error: "Path, offset and length are required" });
    }
    try {
      const source = await byteSource(session, sessionId, file);
      res.json(await readRange(source, range.offset, range.length));
    } catch (error) {
      refuse(res, error);
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/{protocol}/findBytes:
   *   post:
   *     summary: Find bytes in a file over FTP, WebDAV or SMB
   *     description: Reads the file from an offset until the bytes appear. Results are read with tasks/poll.
   *     tags: [File Manager]
   *     parameters:
   *       - { in: path, name: protocol, required: true, schema: { type: string } }
   *     responses:
   *       200: { description: The id of the search task. }
   *       400: { description: Bad session, path or bytes. }
   *       403: { description: Session or host access denied. }
   */
  app.post(at("/findBytes"), async (req, res) => {
    const found = owned(req, res);
    if (!found) return;
    const { session, sessionId, userId } = found;
    const search = findParams(req.body);
    const file = req.body?.path;
    if (!search || typeof file !== "string" || !file || file.includes("\0")) {
      return res.status(400).json({ error: "Nothing to find" });
    }
    try {
      const source = await byteSource(session, sessionId, file);
      const taskId = tasks.start(userId, sessionId, (task) =>
        findBytes(task, source, search.needle, search.from, 4 * 1024 * 1024),
      );
      res.json({ taskId });
    } catch (error) {
      refuse(res, error);
    }
  });

  app.get(at("/identifySymlink"), (_req, res) => {
    res.status(404).json({ error: `Symlinks are not resolved over ${label}` });
  });

  async function readBuffer(session: Session, path: string): Promise<Buffer> {
    return run(session, async (fs) => {
      const chunks: Buffer[] = [];
      let total = 0;
      const sink = new PassThrough();
      sink.on("data", (chunk: Buffer) => {
        total += chunk.length;
        if (total > MAX_READ_BYTES) {
          sink.destroy(new Error("File is too large to open"));
          return;
        }
        chunks.push(chunk);
      });
      await fs.downloadTo(sink, path, 0);
      return Buffer.concat(chunks);
    });
  }

  app.get(at("/readFile"), async (req, res) => {
    const found = owned(req, res, "query");
    if (!found) return;
    const path = req.query.path as string;
    if (!path) return res.status(400).json({ error: "File path is required" });
    try {
      const data = await readBuffer(found.session, path);
      const binary =
        detectBinary(data) ||
        (req.query.preserveBytes === "true" && !isUtf8(data));
      res.json({
        content: data.toString(binary ? "base64" : "utf8"),
        path,
        encoding: binary ? "base64" : "utf8",
      });
    } catch (error) {
      const text = message(error, "Could not read file");
      if (/550|404|not found|no such/i.test(text))
        res.status(404).json({ error: text });
      else refuse(res, error);
    }
  });

  async function writeBuffer(session: Session, path: string, data: Buffer) {
    await run(session, (fs) => fs.uploadFrom(Readable.from([data]), path));
  }

  app.post(at("/writeFile"), async (req, res) => {
    const found = owned(req, res);
    if (!found) return;
    const { path, content, encoding } = req.body;
    if (!path) return res.status(400).json({ error: "File path is required" });
    if (typeof content !== "string") {
      return res.status(400).json({ error: "File content is required" });
    }
    try {
      await writeBuffer(
        found.session,
        path,
        Buffer.from(content, encoding === "base64" ? "base64" : "utf8"),
      );
      res.json({ message: "File written successfully", path });
    } catch (error) {
      refuse(res, error);
    }
  });

  app.post(at("/createFile"), async (req, res) => {
    const found = owned(req, res);
    if (!found) return;
    const { path, fileName, content } = req.body;
    if (!path || !fileName)
      return res.status(400).json({ error: "Path and file name are required" });
    try {
      await writeBuffer(
        found.session,
        joinPath(path, fileName),
        Buffer.from(String(content ?? ""), "utf8"),
      );
      res.json({
        message: "File created successfully",
        path: joinPath(path, fileName),
      });
    } catch (error) {
      refuse(res, error);
    }
  });

  app.post(at("/createFolder"), async (req, res) => {
    const found = owned(req, res);
    if (!found) return;
    const { path, folderName } = req.body;
    if (!path || !folderName)
      return res
        .status(400)
        .json({ error: "Path and folder name are required" });
    try {
      const full = joinPath(path, folderName);
      await run(found.session, (fs) => fs.mkdir(full));
      res.json({ message: "Folder created successfully", path: full });
    } catch (error) {
      refuse(res, error);
    }
  });

  app.delete(at("/deleteItem"), async (req, res) => {
    const found = owned(req, res);
    if (!found) return;
    const { path, isDirectory } = req.body;
    if (!path) return res.status(400).json({ error: "Path is required" });
    try {
      await run(found.session, (fs) => fs.remove(path, isDirectory === true));
      res.json({ message: "Item deleted successfully", path });
    } catch (error) {
      refuse(res, error);
    }
  });

  const cancelled = new ExpiringMap<true>(10 * 60_000, 1000);

  app.post(at("/deleteItems"), async (req, res) => {
    const found = owned(req, res);
    if (!found) return;
    const paths: unknown = req.body?.paths;
    if (
      !Array.isArray(paths) ||
      paths.length === 0 ||
      !paths.every((p) => typeof p === "string" && p)
    ) {
      return res.status(400).json({ error: "paths must be non-empty strings" });
    }
    const dirs = new Set<unknown>(
      Array.isArray(req.body?.directories) ? req.body.directories : [],
    );
    const key =
      typeof req.body?.opId === "string"
        ? `${found.sessionId}:${req.body.opId}`
        : "";
    const results: Array<{ path: string; error?: string }> = [];
    for (const path of new Set(paths as string[])) {
      if (key && cancelled.get(key)) {
        results.push({ path, error: "Cancelled" });
        continue;
      }
      try {
        await run(found.session, (fs) => fs.remove(path, dirs.has(path)));
        results.push({ path });
      } catch (error) {
        results.push({ path, error: message(error, "Could not delete item") });
      }
    }
    if (key) cancelled.delete(key);
    res.json({ results });
  });

  app.post(at("/deleteItems/cancel"), (req, res) => {
    const found = owned(req, res);
    if (!found) return;
    if (typeof req.body?.opId === "string" && req.body.opId.length <= 100)
      cancelled.set(`${found.sessionId}:${req.body.opId}`, true);
    res.json({ status: "success" });
  });

  async function renameTo(
    req: Request,
    res: Response,
    oldPath: string,
    newPath: string,
  ) {
    const found = owned(req, res);
    if (!found) return;
    try {
      await run(found.session, (fs) => fs.rename(oldPath, newPath));
      res.json({ message: "Item renamed successfully", oldPath, newPath });
    } catch (error) {
      refuse(res, error);
    }
  }

  app.put(at("/renameItem"), (req, res) => {
    const { oldPath, newName } = req.body ?? {};
    if (!oldPath || !newName || String(newName).includes("/")) {
      return res
        .status(400)
        .json({ error: "Old path and a new name are required" });
    }
    return renameTo(req, res, oldPath, joinPath(parentOf(oldPath), newName));
  });

  app.put(at("/moveItem"), (req, res) => {
    const { oldPath, newPath } = req.body ?? {};
    if (!oldPath || !newPath) {
      return res.status(400).json({ error: "Old and new paths are required" });
    }
    return renameTo(req, res, oldPath, newPath);
  });

  app.post(at("/downloadFile"), async (req, res) => {
    const found = owned(req, res);
    if (!found) return;
    const path = req.body?.path;
    if (!path)
      return res.status(400).json({ error: "Missing download parameters" });
    try {
      const data = await readBuffer(found.session, path);
      const fileName = path.split("/").pop() || "download";
      res.json({
        content: data.toString("base64"),
        fileName,
        size: data.length,
        mimeType: getMimeType(fileName),
        path,
      });
    } catch (error) {
      refuse(res, error);
    }
  });

  const streamDownload = async (req: Request, res: Response) => {
    // GET is the link the browser downloads from directly.
    const source = req.method === "GET" ? "query" : "body";
    const found = owned(req, res, source);
    if (!found) return;
    const raw = source === "query" ? req.query.path : req.body?.path;
    const path = typeof raw === "string" ? raw : "";
    if (!path)
      return res.status(400).json({ error: "Missing download parameters" });
    const rangeStart = /^bytes=(\d+)-/.exec(String(req.headers.range ?? ""));
    const start = rangeStart ? Number(rangeStart[1]) : 0;
    const fileName = path.split("/").pop() || "download";
    try {
      await run(found.session, async (fs) => {
        let size = 0;
        try {
          size = await fs.size(path);
        } catch {
          // some servers refuse SIZE
        }
        res.setHeader("Content-Type", "application/octet-stream");
        res.setHeader("Content-Disposition", contentDisposition(fileName));
        res.setHeader("Accept-Ranges", "bytes");
        if (start > 0) {
          if (size && start >= size) {
            res.setHeader("Content-Range", `bytes */${size}`);
            res.status(416).end();
            return;
          }
          res.status(206);
          if (size)
            res.setHeader(
              "Content-Range",
              `bytes ${start}-${size - 1}/${size}`,
            );
        }
        if (size) res.setHeader("Content-Length", String(size - start));
        res.on("close", () => {
          if (!res.writableEnded) fs.close();
        });
        const flow = speedLimits.flow(
          found.session.userId,
          trackDownload(req, res, {
            userId: found.session.userId,
            name: fileName,
            hostId: found.session.hostId,
          }),
        );
        const slowed = flow.stream();
        res.once("close", () => {
          slowed.destroy();
          flow.close();
        });
        slowed.on("error", () => {});
        slowed.pipe(res);
        try {
          await fs.downloadTo(slowed, path, start);
        } catch (error) {
          slowed.unpipe(res);
          throw error;
        }
      });
    } catch (error) {
      if (!res.headersSent) {
        refuse(res, error);
      } else {
        res.destroy();
        close(found.sessionId);
      }
    }
  };
  app.post(at("/downloadFileStream"), streamDownload);
  app.get(at("/downloadFileStream"), streamDownload);

  app.post(at("/uploadFileStream"), (req, res) => {
    const userId = ctx.currentActor();
    if (!userId)
      return res.status(401).json({ error: "Authentication required" });
    if (
      !String(req.headers["content-type"] ?? "").includes("multipart/form-data")
    ) {
      return res
        .status(400)
        .json({ error: "Expected multipart/form-data request" });
    }
    let activeSession = "";
    let handled = false;
    let failed = false;
    const fail = (status: number, error: string) => {
      if (failed || res.headersSent) return;
      failed = true;
      res.status(status).json(status >= 500 ? {} : { error });
    };
    const onFile = (
      { name: sentName, stream }: StreamedFile,
      field: (name: string) => string,
    ) => {
      handled = true;
      const sessionId = field("sessionId");
      const session = sessions[sessionId];
      if (!session?.isConnected || session.userId !== userId) {
        stream.resume();
        return fail(
          session ? 403 : 400,
          session
            ? "Session access denied"
            : `${label} connection not established`,
        );
      }
      activeSession = sessionId;
      touch(sessionId);
      const dir = field("path") || "/";
      const name = (field("fileName") || sentName).replace(/[\\/]/g, "");
      if (!name) {
        stream.resume();
        return fail(400, "File name is required");
      }
      const remote = joinPath(dir, name);
      const flow = speedLimits.flow(userId, transferIdOf(field("transfer")));
      res.once("close", () => flow.close());
      const body = flow.through(stream);
      // The upload reports the error; a late one here has no other listener.
      body.on("error", () => {});
      run(session, (fs) => fs.uploadFrom(body, remote)).then(
        () => {
          if (!failed)
            res.json({ message: "File uploaded successfully", path: remote });
        },
        (error) => {
          body.destroy();
          if (error instanceof RemoteStopError) fail(422, error.message);
          else fail(500, message(error, "Upload failed"));
        },
      );
    };
    req.on("aborted", () => close(activeSession));
    receiveUpload(req, res, onFile, (error) => {
      if (error) fail(400, message(error, "Upload failed"));
      else if (!handled) fail(400, "No file was sent");
    });
  });
}

/**
 * Says why it failed only in our own words (a limit, a server that took too
 * long). What a server or library said stays out of the answer.
 */
function refuse(res: Response, error: unknown, status: 500 | 502 = 500) {
  if (error instanceof RemoteStopError) {
    return res.status(422).json({ error: error.message });
  }
  return res.status(status).json({});
}

function loginOf(target: PluginProtocolTarget): RemoteLogin {
  const { authType, username, password } = target.auth;
  const none = authType === "none";
  return {
    host: target.host.ip,
    username: none ? "" : (username ?? ""),
    password: none ? "" : (password ?? ""),
  };
}
