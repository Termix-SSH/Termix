import type { Express, Request, Response } from "express";
import type { SFTPWrapper } from "ssh2";
import type { FeatureContext, FeatureTable } from "../types.js";
import {
  getLiveSessionSftp,
  isSftpUnavailable,
  SessionLostError,
  type SSHSession,
} from "./session.js";
import { sendRemoteFailure } from "./error-message.js";
import { pipelineWriteToSftp } from "./sftp-pipelined-write.js";
import { promisifySftpUnlink } from "./sftp-promisify.js";
import { speedLimits, transferIdOf } from "./speed-limit.js";
import { canRetryWithSudo } from "./sudo-write-stream.js";
import type { UploadRow } from "./tables.js";
import { UploadGuardError } from "./upload-guard.js";
import {
  createPart,
  isPartName,
  NameTakenError,
  NoPartError,
  partSize,
  placePart,
} from "./upload-parts.js";
import { confirmedBytes, confirmedOffset } from "./upload-ranges.js";
import { hostKeyOf, UploadStore, type OpenUpload } from "./upload-store.js";

/** Small enough for proxies that cap a body, big enough to be fast. */
const CHUNK_BYTES = 8 * 1024 * 1024;
const MAX_CHUNK_BYTES = 16 * 1024 * 1024;
/** How far ahead of the confirmed offset a chunk may land. */
const WINDOW_BYTES = 16 * CHUNK_BYTES;
const MAX_PER_USER_AND_HOST = 500;
const DAY_MS = 24 * 60 * 60_000;
/** A host nobody opens any more keeps its part files; the row goes. */
const FORGET_MS = 30 * DAY_MS;

const count = (value: unknown): number | null =>
  Number.isSafeInteger(value) ? (value as number) : null;
/** The same for a query or header value. */
const countIn = (value: unknown): number | null =>
  typeof value === "string" && /^\d{1,16}$/.test(value)
    ? count(Number(value))
    : null;
const text = (value: unknown): string =>
  typeof value === "string" ? value : "";

const goodFolder = (path: string) =>
  path.startsWith("/") &&
  !path.includes("\0") &&
  !path.split("/").includes("..");
const goodName = (name: string) =>
  name !== "" &&
  name !== "." &&
  name !== ".." &&
  !/[/\0]/.test(name) &&
  !isPartName(name);

const join = (directory: string, name: string) =>
  `${directory.replace(/(?<!\/)\/+$/, "")}/${name}`;

/** Browser uploads that go on after a dropped connection or a restart. */
export function registerResumableUploadRoutes(
  app: Express,
  {
    ctx,
    sshSessions,
    verifySessionOwnership,
    table,
  }: {
    ctx: FeatureContext;
    sshSessions: Record<string, SSHSession>;
    verifySessionOwnership: (session: SSHSession, userId: string) => boolean;
    table: FeatureTable<UploadRow>;
  },
): UploadStore {
  const store = new UploadStore(ctx, table);

  function usable(res: Response, value: unknown): SSHSession | null {
    const session = sshSessions[text(value)];
    if (!session?.isConnected) {
      res.status(400).json({
        error: "SSH connection not established",
        disconnected: true,
      });
      return null;
    }
    if (!verifySessionOwnership(session, ctx.currentActor()!)) {
      res.status(403).json({ error: "Session access denied" });
      return null;
    }
    session.lastActive = Date.now();
    return session;
  }

  function failed(res: Response, error: unknown, what: string): void {
    if (res.headersSent) return;
    if (error instanceof SessionLostError) {
      res.status(400).json({ error: error.message, disconnected: true });
    } else if (error instanceof UploadGuardError) {
      res.status(400).json({ error: error.message, code: "refused" });
    } else if (error instanceof NameTakenError) {
      res
        .status(409)
        .json({ error: "A file with this name exists", code: "exists" });
    } else {
      ctx.log.error(what, error as Error);
      sendRemoteFailure(res, "Upload failed", error);
    }
  }

  /** The caller's own upload on this session's host, or an answer. */
  async function find(
    req: Request,
    res: Response,
    session: SSHSession,
  ): Promise<OpenUpload | null> {
    const upload = await store.get(
      ctx.currentActor()!,
      String(req.params.id ?? ""),
    );
    if (upload && upload.hostKey === hostKeyOf(session)) return upload;
    res.status(404).json({ error: "Upload not found", code: "unknown" });
    return null;
  }

  /** True when the caller may write, else the answer went out. */
  function holdsLease(res: Response, id: string, lease: unknown): boolean {
    const state = store.checkLease(id, text(lease));
    if (state === "ok") return true;
    res
      .status(409)
      .json(
        state === "taken"
          ? { error: "The upload goes on in another window", code: "taken" }
          : { error: "Ask where to go on first", code: "resume" },
      );
    return false;
  }

  /** Never while the same upload is being finished or continued. */
  const drop = (sftp: SFTPWrapper, upload: OpenUpload, before = Infinity) =>
    store.serial(upload.id, async () => {
      if (upload.updatedAt >= before) return;
      const size = await partSize(sftp, upload.part);
      if (size !== null) await promisifySftpUnlink(sftp, upload.part);
      await store.remove(upload.id);
    });

  /** What the host still has of an upload, or null to start over. */
  const goOn = (sftp: SFTPWrapper, upload: OpenUpload) =>
    store.serial(upload.id, async () => {
      const there = await partSize(sftp, upload.part);
      if (there === null) {
        await store.remove(upload.id);
        return null;
      }
      const last = upload.received.at(-1)?.[1] ?? 0;
      if (there < last) await store.reset(upload);
      else await store.touch(upload);
      return { upload, lease: store.lease(upload) };
    });

  /** Removes part files nobody came back to for a day. */
  async function sweep(sessions: SSHSession[]): Promise<void> {
    const before = Date.now() - DAY_MS;
    const old = await store.stale(before);
    for (const upload of old) {
      const session = sessions.find(
        (item) =>
          item.isConnected &&
          item.userId === upload.userId &&
          hostKeyOf(item) === upload.hostKey,
      );
      try {
        if (session)
          await drop(await getLiveSessionSftp(session), upload, before);
        else if (upload.updatedAt < Date.now() - FORGET_MS)
          await store.remove(upload.id);
      } catch (error) {
        ctx.log.warn(
          `Could not remove an old unfinished upload: ${(error as Error).message}`,
        );
      }
    }
  }
  ctx.schedule.every(10 * 60_000, () => sweep(Object.values(sshSessions)), {
    id: "unfinished-uploads",
  });

  /**
   * @openapi
   * /plugin-api/file-manager/uploads/start:
   *   post:
   *     summary: Start or continue an upload in chunks
   *     description: Finds your unfinished upload of the same file, or makes a part file next to the target. The answer says which bytes the host has. Calling it again takes the upload over from any other window.
   *     tags:
   *       - File Manager
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [sessionId, directory, name, size, modified, fingerprint]
   *             properties:
   *               sessionId: { type: string }
   *               directory: { type: string }
   *               name: { type: string }
   *               size: { type: integer }
   *               modified: { type: integer, description: Milliseconds since 1970 }
   *               fingerprint: { type: string, description: Hash of the first and last part of the file }
   *               overwrite: { type: boolean }
   *               uploadRoot: { type: string }
   *     responses:
   *       200:
   *         description: Where to go on, or resumable false when this host needs a whole upload.
   *       400:
   *         description: Bad parameters, no session or a refused path.
   *       409:
   *         description: A file with this name exists.
   */
  app.post("/uploads/start", async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const session = usable(res, body.sessionId);
    if (!session) return;
    const directory = text(body.directory);
    const name = text(body.name);
    const size = count(body.size);
    const modified = count(body.modified);
    const fingerprint = text(body.fingerprint);
    if (
      !goodFolder(directory) ||
      !goodName(name) ||
      size === null ||
      size < 1 ||
      modified === null ||
      !/^[\w-]{8,64}$/.test(fingerprint)
    )
      return res.status(400).json({ error: "Invalid upload" });
    const options = {
      overwrite: body.overwrite === true,
      uploadRoot: text(body.uploadRoot) || undefined,
    };
    const whole = () => res.json({ resumable: false });
    if (session.scpLegacy) return whole();

    const userId = ctx.currentActor()!;
    const hostKey = hostKeyOf(session);
    const path = join(directory, name);
    try {
      const sftp = await getLiveSessionSftp(session);
      await store.serial(`${userId}:${hostKey}:${path}`, async () => {
        const mine = await store.list(userId, hostKey);
        const known = mine.find(
          (item) =>
            join(item.directory, item.name) === path &&
            item.size === size &&
            item.modified === modified &&
            item.fingerprint === fingerprint,
        );
        let open = known ? await goOn(sftp, known) : null;
        if (!open) {
          if (mine.length >= MAX_PER_USER_AND_HOST) return whole();
          const place = await createPart(sftp, path, options);
          const upload = await store
            .add(
              userId,
              hostKey,
              { directory, name, size, modified, fingerprint },
              place,
            )
            .catch(async (error) => {
              await promisifySftpUnlink(sftp, place.part).catch(() => {});
              throw error;
            });
          open = { upload, lease: store.lease(upload) };
        }
        const { upload, lease } = open;
        res.json({
          resumable: true,
          id: upload.id,
          lease,
          chunkBytes: CHUNK_BYTES,
          offset: confirmedOffset(upload.received),
          received: upload.received,
        });
      });
    } catch (error) {
      if (
        error instanceof NoPartError ||
        isSftpUnavailable(error) ||
        canRetryWithSudo(session, error)
      ) {
        if (!res.headersSent) whole();
        return;
      }
      failed(res, error, "Could not start an upload:");
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/uploads/{id}/chunk:
   *   put:
   *     summary: Send one chunk of an upload
   *     description: The raw bytes from offset on, up to 16 MB. Several may be under way at once. A chunk that is cut off still counts up to the last byte the host confirmed.
   *     tags:
   *       - File Manager
   *     parameters:
   *       - { in: path, name: id, required: true, schema: { type: string } }
   *       - { in: query, name: sessionId, required: true, schema: { type: string } }
   *       - { in: query, name: lease, required: true, schema: { type: string } }
   *       - { in: query, name: offset, required: true, schema: { type: integer } }
   *       - { in: query, name: transfer, schema: { type: string }, description: Groups requests for the speed limit }
   *     requestBody:
   *       required: true
   *       content:
   *         application/octet-stream:
   *           schema: { type: string, format: binary }
   *     responses:
   *       200:
   *         description: The bytes are on the host.
   *       400:
   *         description: Bad offset or length, or no session.
   *       404:
   *         description: No such upload of yours.
   *       409:
   *         description: Another window took over, or ask where to go on first.
   */
  app.put("/uploads/:id/chunk", async (req, res) => {
    /** Answers without reading the rest of the body. */
    const refuse = (status: number, body: Record<string, unknown>) => {
      req.resume();
      if (!res.headersSent) res.status(status).json(body);
    };
    // Nothing reads the body until the checks are done.
    req.pause();
    const session = usable(res, req.query.sessionId);
    if (!session) return void req.resume();
    const upload = await find(req, res, session).catch((error) => {
      failed(res, error, "Could not read an upload:");
      return null;
    });
    if (!upload) return void req.resume();
    if (!holdsLease(res, upload.id, req.query.lease)) return void req.resume();

    const offset = countIn(req.query.offset);
    const length = countIn(req.headers["content-length"]);
    if (
      offset === null ||
      length === null ||
      length < 1 ||
      length > MAX_CHUNK_BYTES ||
      offset + length > upload.size ||
      offset > confirmedOffset(upload.received) + WINDOW_BYTES
    )
      return refuse(400, { error: "Invalid upload offset", code: "offset" });

    const flow = speedLimits.flow(
      upload.userId,
      transferIdOf(req.query.transfer),
    );
    session.activeOperations += 1;
    try {
      const sftp = await getLiveSessionSftp(session);
      if (req.destroyed) return;
      const source = flow.stream();
      const write = pipelineWriteToSftp(sftp, upload.part, source, {
        flags: "r+",
        start: offset,
      });
      // A cut off body never ends by itself.
      const cut = () => {
        if (!req.complete) source.destroy(new Error("cut"));
      };
      req.once("aborted", cut);
      req.once("close", cut);
      req.once("error", cut);
      req.pipe(source);
      let error: Error | null = null;
      await write.done.catch((reason: Error) => {
        error = reason;
      });
      source.destroy();
      // The upload may be gone or in other hands by now.
      if (store.checkLease(upload.id, text(req.query.lease)) !== "gone") {
        await store.confirm(upload, offset, offset + write.confirmed());
      }
      if (error) {
        if (!req.destroyed) failed(res, error, "Could not write a chunk:");
        return;
      }
      if (!holdsLease(res, upload.id, req.query.lease)) return;
      res.json({ offset: confirmedOffset(upload.received) });
    } catch (error) {
      failed(res, error, "Could not write a chunk:");
      req.resume();
    } finally {
      flow.close();
      session.activeOperations -= 1;
      session.lastActive = Date.now();
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/uploads/{id}/finish:
   *   post:
   *     summary: Give a complete upload its real name
   *     description: Keeps the mode of a file it replaces and sets the time the file had on the computer it came from.
   *     tags:
   *       - File Manager
   *     parameters:
   *       - { in: path, name: id, required: true, schema: { type: string } }
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [sessionId, lease]
   *             properties:
   *               sessionId: { type: string }
   *               lease: { type: string }
   *               overwrite: { type: boolean }
   *               uploadRoot: { type: string }
   *     responses:
   *       200:
   *         description: The file is there.
   *       404:
   *         description: No such upload of yours.
   *       409:
   *         description: Bytes are missing, another window took over or the name exists.
   */
  app.post("/uploads/:id/finish", async (req, res) => {
    const session = usable(res, req.body?.sessionId);
    if (!session) return;
    try {
      await store.serial(req.params.id, async () => {
        // The answer to the first try may have been lost on the way.
        const placed = store.finishedPath(ctx.currentActor()!, req.params.id);
        if (placed)
          return void res.json({
            message: "File uploaded successfully",
            path: placed,
          });
        const upload = await find(req, res, session);
        if (!upload || !holdsLease(res, upload.id, req.body?.lease)) return;
        const sftp = await getLiveSessionSftp(session);
        const size = await partSize(sftp, upload.part);
        const complete = confirmedOffset(upload.received) === upload.size;
        if (!complete || size !== upload.size) {
          if (complete) await store.reset(upload);
          return void res
            .status(409)
            .json({ error: "The upload is not complete", code: "resume" });
        }
        await placePart(sftp, upload, {
          overwrite: req.body?.overwrite === true,
          uploadRoot: text(req.body?.uploadRoot) || undefined,
          modified: upload.modified,
        });
        const path = join(upload.directory, upload.name);
        await store.complete(upload, path);
        ctx.log.info(`Upload in chunks completed: ${path}`);
        res.json({ message: "File uploaded successfully", path });
      });
    } catch (error) {
      failed(res, error, "Could not finish an upload:");
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/uploads:
   *   get:
   *     summary: List your unfinished uploads on a host
   *     tags:
   *       - File Manager
   *     parameters:
   *       - { in: query, name: sessionId, required: true, schema: { type: string } }
   *     responses:
   *       200:
   *         description: Unfinished uploads, newest first.
   *       400:
   *         description: No session.
   */
  app.get("/uploads", async (req, res) => {
    const session = usable(res, req.query.sessionId);
    if (!session) return;
    try {
      await sweep([session]);
      const uploads = await store.list(ctx.currentActor()!, hostKeyOf(session));
      res.json({
        uploads: uploads.map((item) => ({
          id: item.id,
          directory: item.directory,
          name: item.name,
          size: item.size,
          modified: item.modified,
          fingerprint: item.fingerprint,
          sent: confirmedBytes(item.received),
          updatedAt: new Date(item.updatedAt).toISOString(),
        })),
      });
    } catch (error) {
      failed(res, error, "Could not list unfinished uploads:");
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/uploads/{id}:
   *   delete:
   *     summary: Delete an unfinished upload and its part file
   *     tags:
   *       - File Manager
   *     parameters:
   *       - { in: path, name: id, required: true, schema: { type: string } }
   *       - { in: query, name: sessionId, required: true, schema: { type: string } }
   *     responses:
   *       200:
   *         description: Deleted.
   *       404:
   *         description: No such upload of yours.
   */
  app.delete("/uploads/:id", async (req, res) => {
    const session = usable(res, req.query.sessionId);
    if (!session) return;
    try {
      const upload = await find(req, res, session);
      if (!upload) return;
      await drop(await getLiveSessionSftp(session), upload);
      res.json({ ok: true });
    } catch (error) {
      failed(res, error, "Could not delete an unfinished upload:");
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/speed:
   *   post:
   *     summary: Give one of your running transfers its own speed
   *     description: For uploads and downloads this window runs. Copies between hosts use /jobs/{id}/speed.
   *     tags:
   *       - File Manager
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [transfer]
   *             properties:
   *               transfer: { type: string }
   *               limit: { type: integer, nullable: true, description: "Bytes per second. 0 is no limit, null is your default" }
   *     responses:
   *       200:
   *         description: Applies from now on.
   *       400:
   *         description: Bad id or speed.
   */
  app.post("/speed", (req, res) => {
    const id = transferIdOf(req.body?.transfer);
    const limit = req.body?.limit ?? null;
    if (!id || (limit !== null && (count(limit) === null || limit < 0)))
      return res.status(400).json({ error: "Invalid speed limit" });
    speedLimits.set(ctx.currentActor()!, id, limit);
    res.json({ ok: true });
  });

  return store;
}
