import type { Request, Response, Router } from "express";
import type { FeatureContext } from "../types.js";
import {
  MAX_NOTE_LENGTH,
  type RecordingNote,
} from "../../../types/session-recording/api.js";
import type { AccessLog } from "./access.js";
import {
  MAX_NOTES,
  type NoteRow,
  type RecordingRepository,
  type RecordingRow,
} from "./repository.js";
import { DELETE_PERMISSION, positive, userIdOf } from "./request.js";

// The column is a 32 bit integer on Postgres and MySQL.
const MAX_AT = 2_147_483_647;

/** The note as saved, or null when it is empty or too long. */
function noteText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed && trimmed.length <= MAX_NOTE_LENGTH ? trimmed : null;
}

const publicNote = (note: NoteRow, userId: string): RecordingNote => ({
  id: note.id,
  at: note.at,
  username: note.username,
  text: note.note,
  mine: note.userId === userId,
});

const badText = (res: Response) =>
  res.status(400).json({
    error: `Enter a note of up to ${MAX_NOTE_LENGTH} characters`,
  });

/**
 * Notes follow their recording: whoever may watch it reads them and may add
 * one. They live in their own table, so the file and its checksum never change.
 */
export function registerNoteRoutes(
  router: Router,
  ctx: FeatureContext,
  deps: {
    repository: RecordingRepository;
    access: AccessLog;
    handle: (
      what: string,
      run: (req: Request, res: Response) => Promise<unknown>,
    ) => (req: Request, res: Response) => void;
    /** The recording when the caller may watch it, else it has answered. */
    allowed: (req: Request, res: Response) => Promise<RecordingRow | null>;
  },
): void {
  const { repository, access, handle, allowed } = deps;

  /** A note of this recording that can still be changed, else it has answered. */
  async function changeable(
    req: Request,
    res: Response,
  ): Promise<{ row: RecordingRow; note: NoteRow } | null> {
    const row = await allowed(req, res);
    if (!row) return null;
    const id = positive(req.params.noteId);
    const note = id ? await repository.findNote(row.id, id) : null;
    if (!note) {
      res.status(404).json({ error: "Not found" });
      return null;
    }
    if (row.hold) {
      res.status(409).json({ error: "The recording is on hold" });
      return null;
    }
    return { row, note };
  }

  /**
   * @openapi
   * /plugin-api/session-recording/{id}/notes:
   *   get:
   *     summary: List the notes of a recording
   *     tags:
   *       - Session Recording
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema: { type: integer }
   *     responses:
   *       200:
   *         description: The notes in the order of their times, each with at in milliseconds, username, text, and mine for the caller's own.
   *       404:
   *         description: No such recording, or it is someone else's.
   */
  router.get(
    "/:id/notes",
    handle("read the notes", async (req, res) => {
      const row = await allowed(req, res);
      if (!row) return;
      const userId = userIdOf(req);
      res.setHeader("Cache-Control", "no-store");
      res.json({
        notes: (await repository.listNotes(row.id)).map((note) =>
          publicNote(note, userId),
        ),
      });
    }),
  );

  /**
   * @openapi
   * /plugin-api/session-recording/{id}/notes:
   *   post:
   *     summary: Add a note at a point of a recording
   *     description: Anyone who may watch the recording may add one, also while it is on hold. The recording file does not change.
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
   *             required: [at, text]
   *             properties:
   *               at: { type: integer, description: Milliseconds since the start }
   *               text: { type: string, maxLength: 500 }
   *     responses:
   *       200:
   *         description: The new note.
   *       400:
   *         description: No text or too long, a wrong time, or an old text recording.
   *       404:
   *         description: No such recording, or it is someone else's.
   *       409:
   *         description: The session is still being recorded, or there are too many notes.
   */
  router.post(
    "/:id/notes",
    handle("save the note", async (req, res) => {
      const row = await allowed(req, res);
      if (!row) return;
      const at = req.body?.at;
      const note = noteText(req.body?.text);
      if (!note) return badText(res);
      if (!Number.isInteger(at) || at < 0 || at > MAX_AT) {
        return res.status(400).json({ error: "Invalid time" });
      }
      if (row.format === "text") {
        return res
          .status(400)
          .json({ error: "Old text recordings have no times" });
      }
      if (!row.endedAt) {
        return res
          .status(409)
          .json({ error: "The session is still being recorded" });
      }
      if ((await repository.listNotes(row.id)).length >= MAX_NOTES) {
        return res
          .status(409)
          .json({ error: "This recording has too many notes" });
      }
      const userId = userIdOf(req);
      const added = await repository.addNote({
        recordingId: row.id,
        userId,
        at,
        note,
      });
      await access.noted("added", row, req, added);
      res.json({ note: publicNote(added, userId) });
    }),
  );

  /**
   * @openapi
   * /plugin-api/session-recording/{id}/notes/{noteId}: # plugin-id-ok: not the Notes plugin
   *   put:
   *     summary: Change your own note
   *     tags:
   *       - Session Recording
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema: { type: integer }
   *       - in: path
   *         name: noteId
   *         required: true
   *         schema: { type: integer }
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [text]
   *             properties:
   *               text: { type: string, maxLength: 500 }
   *     responses:
   *       200:
   *         description: Saved.
   *       400:
   *         description: No text, or too long.
   *       403:
   *         description: The note is someone else's.
   *       404:
   *         description: No such note, or the recording is someone else's.
   *       409:
   *         description: The recording is on hold.
   */
  router.put(
    "/:id/notes/:noteId", // plugin-id-ok: a recording's notes, not the Notes plugin
    handle("save the note", async (req, res) => {
      const found = await changeable(req, res);
      if (!found) return;
      if (found.note.userId !== userIdOf(req)) {
        return res
          .status(403)
          .json({ error: "Only its author changes a note" });
      }
      const note = noteText(req.body?.text);
      if (!note) return badText(res);
      await repository.changeNote(found.note.id, note);
      await access.noted("changed", found.row, req, found.note);
      res.json({ success: true });
    }),
  );

  /**
   * @openapi
   * /plugin-api/session-recording/{id}/notes/{noteId}: # plugin-id-ok: not the Notes plugin
   *   delete:
   *     summary: Delete a note
   *     description: Your own, or any note for someone who may delete the recording.
   *     tags:
   *       - Session Recording
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema: { type: integer }
   *       - in: path
   *         name: noteId
   *         required: true
   *         schema: { type: integer }
   *     responses:
   *       200:
   *         description: Deleted.
   *       403:
   *         description: The note is someone else's.
   *       404:
   *         description: No such note, or the recording is someone else's.
   *       409:
   *         description: The recording is on hold.
   */
  router.delete(
    "/:id/notes/:noteId", // plugin-id-ok: a recording's notes, not the Notes plugin
    handle("delete the note", async (req, res) => {
      const found = await changeable(req, res);
      if (!found) return;
      const userId = userIdOf(req);
      if (
        found.note.userId !== userId &&
        !(await ctx.permissions.has(userId, DELETE_PERMISSION))
      ) {
        return res.status(403).json({ error: "This note is not yours" });
      }
      await repository.removeNote(found.note.id);
      await access.noted("deleted", found.row, req, found.note);
      res.json({ success: true });
    }),
  );
}
