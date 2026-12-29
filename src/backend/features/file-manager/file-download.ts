import type { Readable } from "node:stream";
import type { Response } from "express";
import { shellQuote } from "../../../types/shell-quote.js";
import type { FeatureContext } from "../types.js";
import { isPermissionDenied, pipeCommandDownload } from "./command-download.js";
import {
  channelForSize,
  sharedDownloadChannel,
  type DownloadChannel,
} from "./download-channel.js";
import {
  createDownloadStream,
  createFileReadStream,
} from "./download-stream.js";
import { sendRemoteFailure } from "./error-message.js";
import { execChannel, getSessionSftp, type SSHSession } from "./session.js";
import { promisifySftpStat } from "./sftp-promisify.js";
import type { Flow } from "./speed-limit.js";

/** The JSON answer holds the file as text, and a string can't get much longer. */
const MAX_IN_MEMORY = 256 * 1024 * 1024;

/**
 * How long a cancelled download waits for the server to confirm the file
 * close before ending its channel. Some servers answer CLOSE only after
 * reading the rest of the file, minutes later for a large one.
 */
const CANCELLED_CLOSE_GRACE_MS = 2000;

/** Refused before anything was read. */
export class NotDownloadableError extends Error {}

export interface FileDownload {
  ctx: FeatureContext;
  session: SSHSession;
  path: string;
  flow: Flow;
}

/**
 * Reads an open ended `Range: bytes=N-` header. Null means no range (send it all),
 * "invalid" means the start is past the end.
 */
function parseRangeStart(
  header: string | undefined,
  size: number,
): number | null | "invalid" {
  if (!header) return null;
  const match = /^bytes=(\d+)-$/.exec(header.trim());
  if (!match) return null;
  const start = Number(match[1]);
  if (!Number.isSafeInteger(start)) return "invalid";
  if (start === 0) return null;
  return start < size ? start : "invalid";
}

/** Streams a file through `cat`, as root when a sudo password is given. */
export function sendWithCat(
  { session, path, flow }: FileDownload,
  res: Response,
  sudoPassword?: string,
): void {
  const cat = `cat -- ${shellQuote(path)}`;
  execChannel(
    session,
    sudoPassword ? `sudo -S -p '' ${cat}` : cat,
    (error, stream) => {
      if (error) {
        if (!res.headersSent) sendRemoteFailure(res, "Download failed", error);
        return;
      }
      pipeCommandDownload(stream, res, {
        // stdin, not argv: keeps the password out of the process list
        stdin: sudoPassword && `${sudoPassword}\n`,
        flow,
        connected: () => session.isConnected,
      });
    },
  );
}

/**
 * A file only root can read: cat it through sudo when the session has a sudo
 * password, else tell the browser to ask for one.
 */
function sendWithSudo(download: FileDownload, res: Response): void {
  for (const name of ["Content-Length", "Content-Range", "Accept-Ranges"])
    res.removeHeader(name);
  const { sudoPassword } = download.session;
  if (!sudoPassword) {
    res.status(403).json({ error: "Permission denied", needsSudo: true });
    return;
  }
  res.status(200);
  sendWithCat(download, res, sudoPassword);
}

function pipeFile(
  download: FileDownload,
  res: Response,
  { sftp, release, giveUp }: DownloadChannel,
  size: number,
  start: number,
): void {
  // Files under /proc say 0 and still have content.
  const source: Readable =
    size > 0
      ? createDownloadStream(sftp, download.path, size, start)
      : sftp.createReadStream(download.path);
  source.on("close", release);
  res.on("close", () => {
    source.destroy();
    setTimeout(() => {
      // `closed` is true once the stream finished, so a normal download
      // never gives up. Still open: the server is not answering this
      // cancelled file, so retire the channel rather than let it jam.
      if (source.closed) release();
      else giveUp();
    }, CANCELLED_CLOSE_GRACE_MS).unref();
  });
  source.on("error", (error) => {
    if (res.headersSent) return void res.destroy();
    if (isPermissionDenied(error)) {
      release();
      return sendWithSudo(download, res);
    }
    res.removeHeader("Content-Length");
    sendRemoteFailure(res, "Download failed", error);
  });
  const slowed = download.flow.through(source);
  res.on("close", () => slowed.destroy());
  slowed.on("error", () => {});
  slowed.pipe(res);
}

/** Streams a file over SFTP, from the start of `range` when it has one. */
export async function sendOverSftp(
  download: FileDownload,
  res: Response,
  range: string | undefined,
): Promise<void> {
  const { ctx, session, path } = download;
  const warn = (error: Error) =>
    ctx.log.warn(
      `Could not open a download SFTP channel, using a shared one: ${error.message}`,
    );
  let channel: DownloadChannel | undefined;
  try {
    const shared = await sharedDownloadChannel(session, warn);
    const stats = await promisifySftpStat(shared.sftp, path);
    if (!stats.isFile())
      return void res
        .status(400)
        .json({ error: "Cannot download directories" });
    const start = parseRangeStart(range, stats.size);
    if (start === "invalid") {
      res.setHeader("Content-Range", `bytes */${stats.size}`);
      return void res.status(416).json({ error: "Range not satisfiable" });
    }
    if (res.destroyed) return;
    channel = await channelForSize(session, shared, stats.size, warn);
    res.setHeader("Accept-Ranges", "bytes");
    if (start) {
      res.status(206);
      res.setHeader(
        "Content-Range",
        `bytes ${start}-${stats.size - 1}/${stats.size}`,
      );
    }
    if (stats.size > 0)
      res.setHeader("Content-Length", String(stats.size - (start ?? 0)));
    if (res.destroyed) return channel.release();
    pipeFile(download, res, channel, stats.size, start ?? 0);
  } catch (error) {
    channel?.release();
    if (res.headersSent) return;
    if (isPermissionDenied(error)) sendWithSudo(download, res);
    else sendRemoteFailure(res, "Download failed", error);
  }
}

const tooLarge = () =>
  new NotDownloadableError(
    `File too large. Maximum size is ${MAX_IN_MEMORY / 1024 / 1024}MB`,
  );

async function collect(source: Readable, flow: Flow): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of flow.through(source)) {
    bytes += (chunk as Buffer).length;
    if (bytes > MAX_IN_MEMORY) {
      source.destroy();
      throw tooLarge();
    }
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

function readWithCat({ session, path, flow }: FileDownload): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execChannel(session, `cat -- ${shellQuote(path)}`, (error, stream) => {
      if (error) return reject(error);
      let stderr = "";
      stream.stderr.on("data", (chunk: Buffer) => {
        if (stderr.length < 4096) stderr += chunk.toString();
      });
      const exit = new Promise<number | null>((done) =>
        stream.on("close", (code: number | null) => done(code)),
      );
      collect(stream, flow)
        .then(async (bytes) => {
          const code = await exit;
          if (code)
            throw new Error(stderr.trim() || `cat exited with code ${code}`);
          if (!session.isConnected) throw new Error("The connection was lost");
          resolve(bytes);
        })
        .catch(reject);
    });
  });
}

/** A whole file in memory, for the answer that carries it as JSON. */
export async function readWhole(download: FileDownload): Promise<Buffer> {
  const { session, path, flow } = download;
  if (session.scpLegacy) return readWithCat(download);
  const sftp = await getSessionSftp(session);
  const stats = await promisifySftpStat(sftp, path);
  if (!stats.isFile())
    throw new NotDownloadableError(
      "Cannot download directories or special files",
    );
  if (stats.size > MAX_IN_MEMORY) throw tooLarge();
  return collect(await createFileReadStream(sftp, path), flow);
}
