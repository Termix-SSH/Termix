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
import { trimEnd } from "../trim.js";
import { refuse, type RemoteRoutes, type RemoteSession } from "./sessions.js";

const FOLLOW_INTERVAL_MS = 3000;

const isPath = (value: unknown): value is string =>
  typeof value === "string" && value !== "" && !value.includes("\0");

/** Looking around: listings, search, following a file and the hex view. */
export function registerBrowseRoutes({
  app,
  ctx,
  at,
  label,
  sessions,
  tasks,
}: RemoteRoutes): void {
  app.get(at("/listFiles"), async (req, res) => {
    const session = sessions.require(req.query.sessionId, res);
    if (!session) return;
    try {
      const listing = await sessions.use(session, async (fs) => {
        const { path } = req.query;
        const dir = isPath(path) && path !== "." ? path : await fs.home();
        return { path: dir, files: await fs.list(dir) };
      });
      res.json(listing);
    } catch (error) {
      refuse(res, error);
    }
  });

  app.get(at("/resolvePath"), async (req, res) => {
    const session = sessions.require(req.query.sessionId, res);
    if (!session) return;
    const path = isPath(req.query.path) ? req.query.path : ".";
    try {
      const resolvedPath = await sessions.use(session, async (fs) => {
        if (path === "." || path === "~") return fs.home();
        if (!path.startsWith("~/")) return path;
        return trimEnd(await fs.home()) + path.slice(1);
      });
      res.json({ resolvedPath });
    } catch (error) {
      refuse(res, error);
    }
  });

  app.get(at("/identifySymlink"), (_req, res) => {
    res.status(404).json({ error: `Symlinks are not resolved over ${label}` });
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
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [sessionId, path, query]
   *             properties:
   *               sessionId:
   *                 type: string
   *               path:
   *                 type: string
   *                 description: Folder to search
   *               query:
   *                 type: string
   *     responses:
   *       200: { description: The id of the search task. }
   *       400: { description: Bad session, folder or search text. }
   *       403: { description: Session or host access denied. }
   */
  app.post(at("/search"), async (req, res) => {
    const session = sessions.require(req.body?.sessionId, res);
    if (!session) return;
    if (!(await allowedOnHost(ctx, session.hostId, "view", res))) return;
    const problem = searchProblem({ ...req.body, mode: "names" });
    if (problem) return res.status(400).json({ error: problem });
    const taskId = tasks.start(session.userId, req.body.sessionId, (task) =>
      searchByWalking(
        task,
        (folder) => sessions.use(session, (fs) => fs.list(folder)),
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
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [sessionId, path]
   *             properties:
   *               sessionId:
   *                 type: string
   *               path:
   *                 type: string
   *     responses:
   *       200: { description: The id of the follow task. }
   *       400: { description: Bad session or path. }
   *       403: { description: Session or host access denied. }
   */
  app.post(at("/follow"), async (req, res) => {
    const session = sessions.require(req.body?.sessionId, res);
    if (!session) return;
    if (!(await allowedOnHost(ctx, session.hostId, "view", res))) return;
    const file = req.body.path;
    if (!isPath(file)) {
      return res.status(400).json({ error: "File path is required" });
    }
    const taskId = tasks.start(session.userId, req.body.sessionId, (task) =>
      followBySize(
        task,
        {
          size: () => sessions.use(session, (fs) => fs.size(file)),
          read: (start, end) => readPart(session, file, start, end - start),
        },
        FOLLOW_INTERVAL_MS,
      ),
    );
    res.json({ taskId });
  });

  async function readPart(
    session: RemoteSession,
    path: string,
    start: number,
    length: number,
  ): Promise<Buffer> {
    if (length <= 0) return Buffer.alloc(0);
    return Buffer.from(
      await sessions.use(session, (fs) => fs.readRange(path, start, length)),
    );
  }

  /** A file on this server, read in parts for the hex view. */
  const byteSource = async (
    session: RemoteSession,
    path: string,
  ): Promise<ByteSource> => ({
    size: await sessions.use(session, (fs) => fs.size(path)),
    read: (start, length) => readPart(session, path, start, length),
  });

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
    const session = sessions.require(req.query.sessionId, res);
    if (!session) return;
    const range = rangeParams(req.query);
    const file = req.query.path;
    if (!range || !isPath(file)) {
      return res
        .status(400)
        .json({ error: "Path, offset and length are required" });
    }
    try {
      const source = await byteSource(session, file);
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
   *     description: Reads the file from an offset until the bytes appear. Results are read with tasks/poll. Needs view access on a shared host.
   *     tags: [File Manager]
   *     parameters:
   *       - { in: path, name: protocol, required: true, schema: { type: string } }
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [sessionId, path, from, bytes]
   *             properties:
   *               sessionId:
   *                 type: string
   *               path:
   *                 type: string
   *               from:
   *                 type: integer
   *               bytes:
   *                 type: string
   *                 description: Bytes to find, base64
   *     responses:
   *       200: { description: The id of the search task. }
   *       400: { description: Bad session, path or bytes. }
   *       403: { description: Session or host access denied. }
   */
  app.post(at("/findBytes"), async (req, res) => {
    const session = sessions.require(req.body?.sessionId, res);
    if (!session) return;
    if (!(await allowedOnHost(ctx, session.hostId, "view", res))) return;
    const search = findParams(req.body);
    const file = req.body.path;
    if (!search || !isPath(file)) {
      return res.status(400).json({ error: "Nothing to find" });
    }
    try {
      const source = await byteSource(session, file);
      const taskId = tasks.start(session.userId, req.body.sessionId, (task) =>
        findBytes(task, source, search.needle, search.from, 4 * 1024 * 1024),
      );
      res.json({ taskId });
    } catch (error) {
      refuse(res, error);
    }
  });
}
