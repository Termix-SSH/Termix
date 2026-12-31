import { Transform } from "node:stream";
import type { Request, Response } from "express";
import { trackDownload } from "../download-job.js";
import { contentDisposition } from "../download-routes.js";
import { isFullPath } from "../open-session.js";
import { speedLimits } from "../speed-limit.js";
import { refuse, type RemoteRoutes, type RemoteSession } from "./sessions.js";
import type { RemoteFs } from "./types.js";

/**
 * Lets exactly this many bytes through. A server that sends fewer ends in an
 * error, so a cut off file is never taken for a whole one.
 */
function exactly(bytes: number): Transform {
  let left = bytes;
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      const part = chunk.length > left ? chunk.subarray(0, left) : chunk;
      left -= part.length;
      done(null, part);
    },
    flush(done) {
      done(left > 0 ? new Error("The server sent less than it said") : null);
    },
  });
}

/** Sends the headers. Returns where to start, or null once it answered. */
function startAnswer(
  req: Request,
  res: Response,
  name: string,
  size: number,
): number | null {
  const range = /^bytes=(\d+)-/.exec(String(req.headers.range ?? ""));
  // Without a size the answer could not say which part it is.
  const start = range && size ? Number(range[1]) : 0;
  if (start > 0 && start >= size) {
    res.setHeader("Content-Range", `bytes */${size}`);
    res.status(416).end();
    return null;
  }
  res.setHeader("Content-Type", "application/octet-stream");
  res.setHeader("Content-Disposition", contentDisposition(name));
  if (!size) return 0;
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Content-Length", String(size - start));
  if (start > 0) {
    res.status(206);
    res.setHeader("Content-Range", `bytes ${start}-${size - 1}/${size}`);
  }
  return start;
}

const HEADERS = [
  "Content-Disposition",
  "Accept-Ranges",
  "Content-Length",
  "Content-Range",
];

async function send(
  req: Request,
  res: Response,
  session: RemoteSession,
  fs: RemoteFs,
  path: string,
): Promise<void> {
  // Some servers refuse to give a size.
  const size = await fs.size(path).catch(() => 0);
  if (res.destroyed) return;
  const name = path.split("/").pop() || "download";
  const start = startAnswer(req, res, name, size);
  if (start === null) return;
  const { userId, hostId } = session;
  const flow = speedLimits.flow(
    userId,
    trackDownload(req, res, { userId, name, hostId }),
  );
  const slowed = flow.stream();
  res.once("close", () => {
    slowed.destroy();
    flow.close();
  });
  slowed.on("error", () => {});
  const out = size ? slowed.pipe(exactly(size - start)) : slowed;
  out.on("error", () => res.destroy());
  out.pipe(res);
  try {
    await fs.downloadTo(slowed, path, start);
  } catch (error) {
    out.unpipe(res);
    if (res.headersSent) return void res.destroy();
    for (const header of HEADERS) res.removeHeader(header);
    throw error;
  }
}

export function registerDownloadRoutes({
  app,
  at,
  sessions,
}: RemoteRoutes): void {
  const download = async (req: Request, res: Response) => {
    // GET is the link the browser downloads from directly.
    const params = (req.method === "GET" ? req.query : req.body) ?? {};
    const session = sessions.require(params.sessionId, res);
    if (!session) return;
    const { path } = params;
    if (!isFullPath(path)) {
      return void res
        .status(400)
        .json({ error: "Missing download parameters" });
    }
    try {
      await sessions.use(session, (fs) => send(req, res, session, fs, path));
    } catch (error) {
      if (!res.destroyed) refuse(res, error);
    }
  };
  app.post(at("/downloadFileStream"), download);
  app.get(at("/downloadFileStream"), download);
}
