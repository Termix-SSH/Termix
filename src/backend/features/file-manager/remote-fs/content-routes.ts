import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import { PassThrough, Readable } from "node:stream";
import { isEntryName, isFullPath } from "../open-session.js";
import { speedLimits } from "../speed-limit.js";
import { detectBinary, getMimeType } from "../utils.js";
import { decodeWriteContent } from "../write-content.js";
import { entryPath } from "./change-routes.js";
import { RemoteStopError } from "./limits.js";
import { refuse, type RemoteRoutes, type RemoteSession } from "./sessions.js";
import { joinPath, message } from "./types.js";

const MAX_READ_BYTES = 10 * 1024 * 1024;

class TooLargeError extends RemoteStopError {
  constructor() {
    super("File is too large to open");
  }
}

/** The times these servers give are too rough to tell two saves apart. */
const versionOf = (data: Buffer) =>
  createHash("sha256").update(data).digest("hex").slice(0, 32);

const isMissing = (error: unknown) =>
  /^550\b|not found$|no such file/i.test(message(error, ""));

/** Whole files in one answer: the editor, previews and new files. */
export function registerContentRoutes({
  app,
  at,
  sessions,
}: RemoteRoutes): void {
  function readBuffer(session: RemoteSession, path: string): Promise<Buffer> {
    return sessions.use(session, async (fs) => {
      const chunks: Buffer[] = [];
      let total = 0;
      const sink = new PassThrough();
      sink.on("data", (chunk: Buffer) => {
        total += chunk.length;
        if (total > MAX_READ_BYTES) sink.destroy(new TooLargeError());
        else chunks.push(chunk);
      });
      await fs.downloadTo(sink, path, 0);
      return Buffer.concat(chunks);
    });
  }

  async function writeBuffer(
    session: RemoteSession,
    path: string,
    data: Buffer,
    overwrite: boolean,
  ): Promise<void> {
    const flow = speedLimits.flow(session.userId);
    try {
      await flow.take(data.length);
      await sessions.use(session, (fs) =>
        fs.uploadFrom(Readable.from([data]), path, overwrite),
      );
    } finally {
      flow.close();
    }
  }

  /** Whether the file is another one than the editor opened. */
  async function changedSince(
    session: RemoteSession,
    path: string,
    expected: string,
  ): Promise<string | null> {
    try {
      const version = versionOf(await readBuffer(session, path));
      return version === expected ? null : version;
    } catch (error) {
      if (error instanceof TooLargeError) return "too-large";
      if (isMissing(error)) return null;
      throw error;
    }
  }

  app.get(at("/readFile"), async (req, res) => {
    const session = sessions.require(req.query.sessionId, res);
    if (!session) return;
    const { path } = req.query;
    if (!isFullPath(path)) {
      return res.status(400).json({ error: "File path is required" });
    }
    try {
      const data = await readBuffer(session, path);
      const binary =
        detectBinary(data) ||
        (req.query.preserveBytes === "true" && !isUtf8(data));
      const encoding = binary ? "base64" : "utf8";
      res.json({
        content: data.toString(encoding),
        path,
        encoding,
        version: versionOf(data),
      });
    } catch (error) {
      if (isMissing(error))
        res.status(404).json({ error: "File not found", fileNotFound: true });
      else refuse(res, error);
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/{protocol}/writeFile:
   *   post:
   *     summary: Save a file over FTP, WebDAV, SMB or in a container
   *     description: The old file stays as it was until the new one is complete.
   *     tags: [File Manager]
   *     parameters:
   *       - { in: path, name: protocol, required: true, schema: { type: string } }
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [sessionId, path, content]
   *             properties:
   *               sessionId: { type: string }
   *               path: { type: string }
   *               content: { type: string }
   *               encoding: { type: string, enum: [utf8, base64] }
   *               expected: { type: string, description: The version readFile gave. }
   *     responses:
   *       200: { description: "Saved. Holds the new version." }
   *       400: { description: Bad session, path or content. }
   *       409: { description: "The file changed since expected was read. Holds conflict and the version it has now." }
   *       422: { description: "The server refused it, the answer says why." }
   */
  app.post(at("/writeFile"), async (req, res) => {
    const session = sessions.require(req.body?.sessionId, res);
    if (!session) return;
    const { content, encoding, expected } = req.body;
    const path = entryPath(req.body.path);
    if (!path) return res.status(400).json({ error: "File path is required" });
    if (typeof content !== "string") {
      return res.status(400).json({ error: "File content is required" });
    }
    const data = decodeWriteContent(content, encoding);
    try {
      const version =
        typeof expected === "string"
          ? await changedSince(session, path, expected)
          : null;
      if (version) {
        return res.status(409).json({
          error: "The file was changed by someone else since it was opened",
          conflict: true,
          version,
        });
      }
      await writeBuffer(session, path, data, true);
      res.json({
        message: "File written successfully",
        path,
        version: versionOf(data),
      });
    } catch (error) {
      refuse(res, error);
    }
  });

  app.post(at("/createFile"), async (req, res) => {
    const session = sessions.require(req.body?.sessionId, res);
    if (!session) return;
    const { path, fileName, content } = req.body;
    if (!isFullPath(path) || !isEntryName(fileName)) {
      return res.status(400).json({ error: "Path and file name are required" });
    }
    const full = joinPath(path, fileName);
    try {
      const data = Buffer.from(String(content ?? ""), "utf8");
      await writeBuffer(session, full, data, false);
      res.json({ message: "File created successfully", path: full });
    } catch (error) {
      refuse(res, error);
    }
  });

  app.post(at("/downloadFile"), async (req, res) => {
    const session = sessions.require(req.body?.sessionId, res);
    if (!session) return;
    const { path } = req.body;
    if (!isFullPath(path)) {
      return res.status(400).json({ error: "Missing download parameters" });
    }
    const flow = speedLimits.flow(session.userId);
    try {
      const data = await readBuffer(session, path);
      await flow.take(data.length);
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
    } finally {
      flow.close();
    }
  });
}
