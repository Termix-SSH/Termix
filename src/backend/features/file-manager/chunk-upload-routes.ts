import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import type { Express, Request, Response } from "express";
import type { SFTPWrapper } from "ssh2";
import { shellQuote } from "../../../types/shell-quote.js";
import { cleanUp } from "./leftovers.js";
import { joinPath, openSession, type SessionDeps } from "./open-session.js";
import { getLiveSessionSftp, type SSHSession } from "./session.js";
import { pipelineWriteToSftp } from "./sftp-pipelined-write.js";
import { speedLimits, transferIdOf } from "./speed-limit.js";
import { goneSignal, sendUploadFailure } from "./stream-upload-routes.js";
import { UploadStoppedError } from "./stream-upload.js";
import { canRetryWithSudo, sudoReceive } from "./sudo-write-stream.js";
import { buildLinkGuardCommand } from "./upload-guard.js";
import {
  createPart,
  dropPart,
  partSize,
  placePart,
  type PartTarget,
} from "./upload-parts.js";

/** An upload that has more chunks to come. */
interface ChunkUpload extends PartTarget {
  /** Written by root, since the login may not. */
  sudo: boolean;
  next: number;
  session: SSHSession;
  /** Removes the part when no more chunks come. */
  timer?: NodeJS.Timeout;
}

/** How long an upload may wait for its next chunk. */
const OPEN_MS = 6 * 60 * 60_000;
const MAX_OPEN = 2000;

interface Chunk {
  session: SSHSession;
  target: string;
  bytes: Buffer;
  offset: number;
  total: number;
  overwrite: boolean;
  uploadRoot?: string;
  signal: AbortSignal;
}

/** A chunk that does not follow the one before it. */
class OutOfOrderError extends Error {}

const queryText = (value: unknown): string | undefined => {
  const first: unknown = Array.isArray(value) ? value[0] : value;
  return typeof first === "string" ? first : undefined;
};

const byteCount = (value: unknown): number | null => {
  const text = queryText(value);
  if (!text) return null;
  const parsed = Number(text);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
};

async function readBody(req: Request, signal: AbortSignal): Promise<Buffer> {
  // Some middleware already collected the request.
  if (Buffer.isBuffer(req.body)) return req.body;
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    if (signal.aborted) throw new UploadStoppedError();
    chunks.push(chunk);
    bytes += chunk.length;
  }
  return Buffer.concat(chunks, bytes);
}

const partOf = (target: string) => {
  const cut = target.lastIndexOf("/") + 1;
  return `${target.slice(0, cut)}.upload.${randomBytes(6).toString("hex")}.termix-part`;
};

/** The first chunk makes the part file, as root and with the old one's mode. */
const startAsRoot = (part: string, target: string) =>
  `t=${target}; [ ! -L "$t" ] || t=$(readlink -f "$t"); if [ -e "$t" ]; then cp -p "$t" ${part} && cat > ${part}; else cat > ${part}; fi`;

const finishAsRoot = (part: string, target: string, c: Chunk) =>
  `[ "$(wc -c < ${part})" -eq ${c.total} ] && { t=${target}; [ ! -L "$t" ] || t=$(readlink -f "$t"); ${c.overwrite ? "" : `[ ! -e "$t" ] && `}mv -f ${part} "$t"; }`;

const removePart = ({ session, part, sudo }: ChunkUpload): Promise<void> =>
  sudo
    ? cleanUp(session, (open) =>
        sudoReceive(open, `rm -f -- ${shellQuote(part)}`, Buffer.alloc(0)),
      )
    : dropPart(session, part);

/** Uploads sent as raw chunks, in order. */
export function registerFileChunkUploadRoutes(
  app: Express,
  deps: SessionDeps,
): void {
  const { ctx } = deps;
  const open = new Map<string, ChunkUpload>();
  ctx.disposables.add(() => {
    for (const { timer } of open.values()) clearTimeout(timer);
    open.clear();
  });

  function forget(key: string): void {
    clearTimeout(open.get(key)?.timer);
    open.delete(key);
  }

  /** Ends an upload that will not finish, with its part. */
  async function discard(key: string): Promise<void> {
    const upload = open.get(key);
    forget(key);
    if (upload) await removePart(upload);
  }

  function keepOpen(key: string, upload: ChunkUpload): void {
    forget(key);
    const [oldest] = open.keys();
    if (oldest !== undefined && open.size >= MAX_OPEN) void discard(oldest);
    const timer = setTimeout(() => void discard(key), OPEN_MS).unref();
    open.set(key, { ...upload, timer });
  }

  async function writeAsRoot(chunk: Chunk, upload: ChunkUpload): Promise<void> {
    const { session, target, offset, bytes, total, uploadRoot } = chunk;
    const part = shellQuote(upload.part);
    const steps = [
      uploadRoot ? buildLinkGuardCommand(uploadRoot, target, "file") : "",
      offset === 0
        ? startAsRoot(part, shellQuote(target))
        : `[ "$(wc -c < ${part})" -eq ${offset} ] && cat >> ${part}`,
      offset + bytes.length >= total
        ? ` && ${finishAsRoot(part, shellQuote(target), chunk)}`
        : "",
    ];
    await sudoReceive(session, steps.join(""), bytes);
  }

  async function start(
    sftp: SFTPWrapper,
    { session, target, overwrite, uploadRoot }: Chunk,
  ): Promise<ChunkUpload> {
    try {
      const place = await createPart(sftp, target, { overwrite, uploadRoot });
      return { ...place, session, sudo: false, next: 0 };
    } catch (error) {
      // createPart has no reason for a file only root may write.
      const denied = await new Promise((resolve) =>
        sftp.open(target, "r+", (refusal, handle) => {
          if (refusal) return resolve(refusal);
          sftp.close(handle, () => resolve(null));
        }),
      );
      if (
        !canRetryWithSudo(session, error) &&
        !canRetryWithSudo(session, denied)
      )
        throw error;
      return { part: partOf(target), target, session, sudo: true, next: 0 };
    }
  }

  async function writeChunk(chunk: Chunk, key: string): Promise<void> {
    const { session, bytes, offset, total, overwrite, uploadRoot, signal } =
      chunk;
    const sftp = await getLiveSessionSftp(session);
    if (signal.aborted) throw new UploadStoppedError();
    if (offset === 0) await discard(key);
    const known = offset === 0 ? await start(sftp, chunk) : open.get(key);
    if (known?.next !== offset) throw new OutOfOrderError();
    clearTimeout(known.timer);
    // The person may have connected again since the last chunk.
    const upload = { ...known, session };
    const last = offset + bytes.length >= total;
    try {
      if (upload.sudo) await writeAsRoot(chunk, upload);
      else {
        const sent = pipelineWriteToSftp(
          sftp,
          upload.part,
          Readable.from([bytes], { objectMode: false }),
          { flags: "r+", start: offset },
        );
        signal.addEventListener("abort", sent.abort, { once: true });
        await sent.done;
        if (signal.aborted) throw new UploadStoppedError();
        if (last) {
          if ((await partSize(sftp, upload.part)) !== total)
            throw new Error("The host did not keep all of the file");
          await placePart(sftp, upload, { overwrite, uploadRoot });
        }
      }
    } catch (error) {
      forget(key);
      await removePart(upload);
      throw error;
    }
    if (last) forget(key);
    else keepOpen(key, { ...upload, next: offset + bytes.length });
  }

  /**
   * @openapi
   * /plugin-api/file-manager/uploadFileChunk:
   *   post:
   *     summary: Upload one raw file chunk
   *     description: Writes a raw request body at the supplied byte offset. Used by the phone app and older desktop apps. Chunks go in order, starting at 0, and a file with the same name is replaced by the last one.
   *     tags:
   *       - File Manager
   *     responses:
   *       200:
   *         description: Done.
   *       400:
   *         description: Missing or wrong parameters.
   *       409:
   *         description: The name is taken, or the upload has to start again at offset 0.
   */
  app.post("/uploadFileChunk", async (req: Request, res: Response) => {
    const userId = ctx.currentActor()!;
    const sessionId = queryText(req.query.sessionId);
    const folder = queryText(req.query.path);
    const fileName = queryText(req.query.fileName);
    const offset = byteCount(req.query.offset);
    const total = byteCount(req.query.totalSize);
    if (!sessionId || !folder || !fileName) {
      req.resume();
      return res
        .status(400)
        .json({ error: "Missing sessionId, path, or fileName" });
    }
    if (offset === null || total === null || offset > total) {
      req.resume();
      return res.status(400).json({ error: "Invalid upload offset" });
    }
    const session = openSession(deps, sessionId, res);
    if (!session) return void req.resume();

    const signal = goneSignal(req, res);
    const flow = speedLimits.flow(userId, transferIdOf(req.query.transfer));
    const target = joinPath(folder, fileName);
    session.activeOperations++;
    try {
      const bytes = await readBody(req, signal);
      await flow.take(bytes.length, () => !signal.aborted);
      if (signal.aborted) return;
      await writeChunk(
        {
          session,
          target,
          bytes,
          offset,
          total,
          overwrite: req.query.overwrite !== "false",
          uploadRoot: queryText(req.query.uploadRoot),
          signal,
        },
        `${userId}\0${sessionId}\0${target}`,
      );
      const nextOffset = offset + bytes.length;
      ctx.log.info(
        `File chunk upload completed: ${sessionId} (${target}, offset=${offset}, totalSize=${total})`,
      );
      res.json({
        message: "File chunk uploaded successfully",
        path: target,
        offset,
        bytesWritten: bytes.length,
        nextOffset,
        complete: nextOffset >= total,
      });
    } catch (error) {
      req.resume();
      if (error instanceof OutOfOrderError)
        return res
          .status(409)
          .json({ error: "Start this upload again from the beginning" });
      if (!signal.aborted)
        ctx.log.error(`Chunk upload failed: ${target}`, error as Error);
      if (!signal.aborted) sendUploadFailure(res, error);
    } finally {
      flow.close();
      session.activeOperations--;
    }
  });
}
