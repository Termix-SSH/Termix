import fs from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { NextFunction, Request, Response, Router } from "express";
import type { FeatureContext } from "../types.js";
import {
  RECORDING_SORTS,
  type RecordingSort,
} from "../../../types/session-recording/api.js";
import { recordingName, type AccessLog } from "./access.js";
import { hashPlain, openPlain, type PlainRecording } from "./crypto.js";
import { hostSetting, recordingPolicy } from "./policy.js";
import { unwrapKey, type Recorder } from "./recorder.js";
import type {
  RecordingFilters,
  RecordingRepository,
  RecordingRow,
} from "./repository.js";
import { locate } from "./storage.js";
import { createIndexes } from "./seek.js";
import { castToText, searchCast } from "./text.js";

// Recordings are evidence about a host, so only admins delete them.
const DELETE_PERMISSION = "admin.plugins.manage";

const FILE_TYPES: Record<string, { type: string; extension: string }> = {
  asciicast: { type: "application/x-asciicast", extension: "cast" },
  guacamole: {
    type: "application/vnd.apache.guacamole.recording",
    extension: "guac",
  },
};
const MAX_SEARCH = 200;
const MAX_MATCHES = 1000;
const TEXT = { type: "text/plain; charset=utf-8", extension: "txt" };

const userIdOf = (req: Request) =>
  (req as Request & { userId?: string }).userId ?? "";

const text = (value: unknown) =>
  typeof value === "string" && value ? value : undefined;

const positive = (value: unknown) => {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : undefined;
};

/**
 * The byte range a request asks for. Null without one, "bad" when the file
 * has no such bytes. Several ranges at once get the whole file.
 */
export function parseRange(
  header: string | undefined,
  size: number,
): { start: number; end: number } | "bad" | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? "");
  if (!match || (!match[1] && !match[2])) return null;
  const [, from, to] = match;
  const start = from ? Number(from) : Math.max(0, size - Number(to));
  const end = from && to ? Math.min(Number(to) + 1, size) : size;
  return start >= end || (!from && Number(to) === 0) ? "bad" : { start, end };
}

/** "Web 1 | 2026-12-22 14:05" as a safe file name. */
function downloadName(row: RecordingRow, extension: string): string {
  const target = (row.target ?? `session-${row.id}`)
    .replace(/[^\p{L}\p{N}._-]+/gu, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 80);
  const time = row.startedAt.slice(0, 19).replace(/[^0-9]+/g, "-");
  return `${target || `session-${row.id}`}-${time}.${extension}`;
}

/** What the browser gets: no key and no file path. */
async function publicRow(row: RecordingRow) {
  let flags: unknown = [];
  try {
    flags = row.flags ? JSON.parse(row.flags) : [];
  } catch {
    // Left by an old version; nothing to show.
  }
  let sizeBytes = row.sizeBytes;
  if (sizeBytes === null) {
    const file = await locate(row.recordingPath);
    sizeBytes = file
      ? await fs.stat(file).then(
          (stat) => stat.size,
          () => null,
        )
      : null;
  }
  return {
    id: row.id,
    hostId: row.hostId,
    userId: row.userId,
    username: row.username,
    target: row.target,
    startedAt: row.startedAt,
    endedAt: row.endedAt,
    duration: row.duration,
    protocol: row.protocol,
    format: row.format,
    terminatedByOwner: !!row.terminatedByOwner,
    terminationReason: row.terminationReason,
    cutShort: row.cutShort,
    sha256: row.sha256,
    hold: !!row.hold,
    flags: Array.isArray(flags) ? flags : [],
    encrypted: !!row.wrappedKey,
    sizeBytes,
    // Older clients read this only to know that there is a file.
    recordingPath: row.recordingPath ? "stored" : null,
  };
}

export function registerRoutes(
  router: Router,
  ctx: FeatureContext,
  deps: {
    repository: RecordingRepository;
    recorder: Recorder;
    access: AccessLog;
  },
): void {
  const { repository, recorder, access } = deps;
  const indexOf = createIndexes();

  const handle =
    (what: string, run: (req: Request, res: Response) => Promise<unknown>) =>
    (req: Request, res: Response) => {
      run(req, res).catch((error: unknown) => {
        // The person closed the player or stopped the download.
        if (res.destroyed) return;
        ctx.log.error(`Failed to ${what}`, error);
        if (res.headersSent) res.destroy();
        else res.status(500).json({ error: `Failed to ${what}` });
      });
    };

  const isAuditor = (req: Request) =>
    ctx.permissions.has(userIdOf(req), "audit");

  const requireAuditor = async (req: Request, res: Response) => {
    if (await isAuditor(req)) return true;
    res.status(403).json({ error: "Needs the audit permission" });
    return false;
  };

  /** Rows made before 27.1 don't say what they were connected to. */
  async function named(row: RecordingRow): Promise<RecordingRow> {
    if (row.target || !row.hostId) return row;
    const name = await repository.hostNameOf(row.hostId);
    return name ? { ...row, target: name } : row;
  }

  /** The recording when it is the caller's own or they audit, else a 404. */
  async function allowed(
    req: Request,
    res: Response,
  ): Promise<RecordingRow | null> {
    const id = positive(req.params.id);
    if (!id) {
      res.status(400).json({ error: "Invalid id" });
      return null;
    }
    const row = await repository.findById(id);
    if (!row || (row.userId !== userIdOf(req) && !(await isAuditor(req)))) {
      res.status(404).json({ error: "Not found" });
      return null;
    }
    return named(row);
  }

  async function open(row: RecordingRow): Promise<PlainRecording | null> {
    const file = await locate(row.recordingPath);
    return file ? openPlain(file, await unwrapKey(row.wrappedKey)) : null;
  }

  /**
   * @openapi
   * /plugin-api/session-recording/policy:
   *   get:
   *     summary: Get what applies to a session with no host
   *     description: Whether a local terminal, serial port or quick connect is recorded, and whether an admin requires it.
   *     tags:
   *       - Session Recording
   *     responses:
   *       200:
   *         description: Recording is on, required, and keeps typed keys or not.
   */
  router.get(
    "/policy",
    handle("read the recording settings", async (_req, res) => {
      res.json(await recordingPolicy(null));
    }),
  );

  router.use((req: Request, res: Response, next: NextFunction) => {
    ctx.permissions
      .has(userIdOf(req), "view")
      .then((may) =>
        may
          ? next()
          : res
              .status(403)
              .json({ error: "Permission session-recording.view is required" }),
      )
      .catch(next);
  });

  /**
   * @openapi
   * /plugin-api/session-recording:
   *   get:
   *     summary: List session recordings
   *     description: The caller's own recordings, newest first. With scope=all everyone's, which needs session-recording.audit.
   *     tags:
   *       - Session Recording
   *     parameters:
   *       - in: query
   *         name: scope
   *         schema: { type: string, enum: [own, all], default: own }
   *       - in: query
   *         name: userId
   *         description: Only with scope=all.
   *         schema: { type: string }
   *       - in: query
   *         name: hostId
   *         schema: { type: integer }
   *       - in: query
   *         name: protocol
   *         schema: { type: string }
   *       - in: query
   *         name: from
   *         schema: { type: string, format: date-time }
   *       - in: query
   *         name: to
   *         schema: { type: string, format: date-time }
   *       - in: query
   *         name: search
   *         description: Part of a host name, a person or a type.
   *         schema: { type: string }
   *       - in: query
   *         name: sort
   *         schema: { type: string, enum: [target, protocol, username, startedAt, duration, sizeBytes], default: startedAt }
   *       - in: query
   *         name: order
   *         schema: { type: string, enum: [asc, desc], default: desc }
   *       - in: query
   *         name: limit
   *         schema: { type: integer, default: 200, maximum: 1000 }
   *       - in: query
   *         name: offset
   *         schema: { type: integer, default: 0 }
   *     responses:
   *       200:
   *         description: The recordings, and in total how many match.
   *       403:
   *         description: scope=all without the audit permission.
   */
  router.get(
    "/",
    handle("list session recordings", async (req, res) => {
      const { query } = req;
      const all = query.scope === "all";
      if (all && !(await requireAuditor(req, res))) return;
      const filters: RecordingFilters = {
        userId: all ? text(query.userId) : userIdOf(req),
        hostId: positive(query.hostId),
        protocol: text(query.protocol),
        from: text(query.from),
        to: text(query.to),
        search: text(query.search)?.trim().slice(0, MAX_SEARCH),
        sort: RECORDING_SORTS.find((sort) => sort === query.sort) as
          RecordingSort | undefined,
        ascending: query.order === "asc",
        limit: positive(query.limit),
        offset: positive(query.offset),
      };
      const rows = await repository.list(filters);
      res.json({
        total: await repository.count(filters),
        logs: await Promise.all(
          rows.map(async (row) => publicRow(await named(row))),
        ),
      });
    }),
  );

  /**
   * @openapi
   * /plugin-api/session-recording/{id}:
   *   get:
   *     summary: Get one session recording
   *     tags:
   *       - Session Recording
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema: { type: integer }
   *     responses:
   *       200:
   *         description: The recording.
   *       404:
   *         description: No such recording, or it is someone else's.
   */
  router.get(
    "/:id",
    handle("read the recording", async (req, res) => {
      const row = await allowed(req, res);
      if (!row) return;
      res.json({
        log: {
          ...(await publicRow(row)),
          includeOutputTimestamps:
            row.hostId !== null &&
            (await hostSetting<boolean>(
              row.hostId,
              "includeOutputTimestamps",
            )) === true,
        },
      });
    }),
  );

  /**
   * @openapi
   * /plugin-api/session-recording/{id}/content:
   *   get:
   *     summary: Read or download a recording
   *     description: Streams the decrypted recording. One byte range is answered with 206, except for format=text.
   *     tags:
   *       - Session Recording
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema: { type: integer }
   *       - in: query
   *         name: purpose
   *         schema: { type: string, enum: [view, download], default: view }
   *       - in: query
   *         name: format
   *         description: text turns a terminal recording into plain text.
   *         schema: { type: string, enum: [raw, text], default: raw }
   *       - in: query
   *         name: timestamps
   *         description: With format=text, starts every line with its UTC time.
   *         schema: { type: boolean, default: false }
   *       - in: header
   *         name: Range
   *         schema: { type: string }
   *     responses:
   *       200:
   *         description: The recording.
   *       206:
   *         description: The bytes asked for.
   *       400:
   *         description: This recording can't be turned into text.
   *       404:
   *         description: No such recording, it is someone else's, or its file is gone.
   *       416:
   *         description: The recording has no such bytes.
   */
  router.get(
    "/:id/content",
    handle("read the recording", async (req, res) => {
      const row = await allowed(req, res);
      if (!row) return;
      const asText = req.query.format === "text" && row.format !== "text";
      if (asText && row.format !== "asciicast") {
        return res
          .status(400)
          .json({ error: "Only terminal recordings have text" });
      }
      const recording = await open(row);
      if (!recording) {
        return res.status(404).json({ error: "The recording file is gone" });
      }
      const download = req.query.purpose === "download";
      const file = asText ? TEXT : (FILE_TYPES[row.format ?? ""] ?? TEXT);

      res.setHeader("Content-Type", file.type);
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      if (download) res.attachment(downloadName(row, file.extension));
      // attachment() guesses a type from the name.
      res.setHeader("Content-Type", file.type);

      let range: { start: number; end: number } | null = null;
      if (!asText) {
        res.setHeader("Accept-Ranges", "bytes");
        const asked = parseRange(req.headers.range, recording.size);
        if (asked === "bad") {
          res.setHeader("Content-Range", `bytes */${recording.size}`);
          return res.status(416).end();
        }
        range = asked;
        const { start, end } = range ?? { start: 0, end: recording.size };
        res.setHeader("Content-Length", end - start);
        if (range) {
          res.status(206);
          res.setHeader(
            "Content-Range",
            `bytes ${start}-${end - 1}/${recording.size}`,
          );
        }
      }
      if (req.method === "HEAD") return res.end();

      await access.opened(
        download ? "downloaded" : "viewed",
        row,
        req,
        !range || range.start === 0,
      );
      const withTimes =
        req.query.timestamps === "true" || req.query.timestamps === "1";
      await pipeline(
        Readable.from(
          asText
            ? castToText(recording.read(), withTimes ? row.startedAt : null)
            : recording.read(range?.start, range?.end),
        ),
        res,
      );
    }),
  );

  /**
   * @openapi
   * /plugin-api/session-recording/{id}/index:
   *   get:
   *     summary: Get how long a recording is and where a player can start in it
   *     tags:
   *       - Session Recording
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema: { type: integer }
   *     responses:
   *       200:
   *         description: durationMs, sizeBytes, and points with a time and a byte offset.
   *       404:
   *         description: No such recording, it is someone else's, or its file is gone.
   */
  router.get(
    "/:id/index",
    handle("read the recording", async (req, res) => {
      const row = await allowed(req, res);
      if (!row) return;
      const recording = await open(row);
      if (!recording) {
        return res.status(404).json({ error: "The recording file is gone" });
      }
      res.setHeader("Cache-Control", "no-store");
      res.json(await indexOf(row.id, row.format, recording));
    }),
  );

  /**
   * @openapi
   * /plugin-api/session-recording/{id}/search:
   *   get:
   *     summary: Find text in a terminal recording
   *     description: Upper and lower case count as the same. What full screen programs drew is left out.
   *     tags:
   *       - Session Recording
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema: { type: integer }
   *       - in: query
   *         name: q
   *         required: true
   *         schema: { type: string, maxLength: 200 }
   *     responses:
   *       200:
   *         description: Up to 1000 matches, each with its line and its time in seconds. more says that there are others.
   *       400:
   *         description: No text to find, or not a terminal recording.
   *       404:
   *         description: No such recording, it is someone else's, or its file is gone.
   */
  router.get(
    "/:id/search",
    handle("search the recording", async (req, res) => {
      const row = await allowed(req, res);
      if (!row) return;
      const query = text(req.query.q)?.slice(0, MAX_SEARCH);
      if (!query?.trim()) {
        return res.status(400).json({ error: "Enter the text to find" });
      }
      if (row.format !== "asciicast") {
        return res
          .status(400)
          .json({ error: "Only terminal recordings have text" });
      }
      const recording = await open(row);
      if (!recording) {
        return res.status(404).json({ error: "The recording file is gone" });
      }
      await access.opened("viewed", row, req, false);
      res.setHeader("Cache-Control", "no-store");
      res.json(
        await searchCast(
          recording.read(),
          query,
          MAX_MATCHES,
          () => res.destroyed,
        ),
      );
    }),
  );

  /**
   * @openapi
   * /plugin-api/session-recording/{id}/access:
   *   get:
   *     summary: List who opened a recording
   *     description: Needs session-recording.audit.
   *     tags:
   *       - Session Recording
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema: { type: integer }
   *     responses:
   *       200:
   *         description: The newest 200 entries.
   *       403:
   *         description: Without the audit permission.
   */
  router.get(
    "/:id/access",
    handle("read who opened the recording", async (req, res) => {
      const row = await allowed(req, res);
      if (!row || !(await requireAuditor(req, res))) return;
      res.json({ access: await repository.listAccess(row.id) });
    }),
  );

  /**
   * @openapi
   * /plugin-api/session-recording/{id}/verify:
   *   post:
   *     summary: Check that a recording was not changed
   *     tags:
   *       - Session Recording
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema: { type: integer }
   *     responses:
   *       200:
   *         description: status is ok, changed, unknown (made before checks existed) or missing.
   */
  router.post(
    "/:id/verify",
    handle("check the recording", async (req, res) => {
      const row = await allowed(req, res);
      if (!row) return;
      const file = await locate(row.recordingPath);
      let status: "ok" | "changed" | "unknown" | "missing";
      if (!file) {
        status = "missing";
      } else if (!row.sha256) {
        status = "unknown";
      } else {
        const key = await unwrapKey(row.wrappedKey);
        // A frame that was changed can't be decrypted at all.
        const hash = await hashPlain(file, key).catch(() => null);
        status = hash === row.sha256 ? "ok" : "changed";
      }
      await access.record("verified", row, req, status);
      if (status === "changed") {
        await ctx.notify
          .send({
            title: `The recording of ${recordingName(row)} was changed on disk`,
            severity: "critical",
            category: "session-recording.tampered",
            audience: { permission: "session-recording.audit" },
            dedupeKey: `tampered:${row.id}`,
            link: { tab: "session-logs" },
          })
          .catch(() => {});
      }
      res.json({ status });
    }),
  );

  /**
   * @openapi
   * /plugin-api/session-recording/{id}/hold:
   *   put:
   *     summary: Put a recording on hold
   *     description: A recording on hold is not removed by age, by size or by hand. Needs session-recording.audit.
   *     tags:
   *       - Session Recording
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema: { type: integer }
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               hold: { type: boolean }
   *     responses:
   *       200:
   *         description: Saved.
   *       403:
   *         description: Without the audit permission.
   */
  router.put(
    "/:id/hold",
    handle("change the hold", async (req, res) => {
      const row = await allowed(req, res);
      if (!row || !(await requireAuditor(req, res))) return;
      const hold = req.body?.hold === true;
      await repository.update(row.id, { hold });
      await access.record(hold ? "hold-on" : "hold-off", row, req);
      res.json({ success: true, hold });
    }),
  );

  /**
   * @openapi
   * /plugin-api/session-recording/{id}:
   *   delete:
   *     summary: Delete a recording
   *     description: Admins only.
   *     tags:
   *       - Session Recording
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema: { type: integer }
   *     responses:
   *       200:
   *         description: Deleted.
   *       403:
   *         description: Only admins delete recordings.
   *       409:
   *         description: It is on hold, or still being made.
   */
  router.delete(
    "/:id",
    handle("delete the recording", async (req, res) => {
      const row = await allowed(req, res);
      if (!row) return;
      if (!(await ctx.permissions.has(userIdOf(req), DELETE_PERMISSION))) {
        return res.status(403).json({ error: "Only admins delete recordings" });
      }
      if (row.hold) {
        return res.status(409).json({ error: "The recording is on hold" });
      }
      if (recorder.isLive(row.id)) {
        return res
          .status(409)
          .json({ error: "The session is still being recorded" });
      }
      if (!(await recorder.remove(row))) {
        return res
          .status(500)
          .json({ error: "Failed to delete the recording" });
      }
      await access.record("deleted", row, req);
      res.json({ success: true });
    }),
  );
}
