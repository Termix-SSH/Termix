/**
 * A host file opened in an editor on this computer, as a temporary copy. Saves
 * come back over the events socket.
 */
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type { Express } from "express";
import type { LocalDeps } from "./local-deps.js";

interface EditorSession {
  userId: string;
  dir: string;
  path: string;
  watcher: fs.FSWatcher;
  timer: NodeJS.Timeout | null;
  lastMtimeMs: number;
  /** Binary files go both ways as base64. */
  encoding: "utf8" | "base64";
}

export function sanitizeFileName(fileName: unknown): string {
  const baseName = path.basename(String(fileName || "file"));

  return baseName.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_") || "file";
}

export function registerLocalEditor(
  app: Express,
  { ctx, handle, emit }: LocalDeps,
): void {
  const editors = new Map<string, EditorSession>();

  const closeEditor = (editId: string) => {
    const session = editors.get(editId);
    if (!session) return;
    if (session.timer) clearTimeout(session.timer);
    try {
      session.watcher.close();
    } catch {
      // already closed
    }
    editors.delete(editId);
    void fsp.rm(session.dir, { recursive: true, force: true }).catch(() => {});
  };
  ctx.disposables.add(() => {
    for (const editId of [...editors.keys()]) closeEditor(editId);
  });

  const notifySaved = async (editId: string) => {
    const session = editors.get(editId);
    if (!session) return;
    try {
      const stat = await fsp.stat(session.path);
      if (stat.mtimeMs === session.lastMtimeMs) return;
      session.lastMtimeMs = stat.mtimeMs;
      const binary = session.encoding === "base64";
      const content = await fsp.readFile(
        session.path,
        binary ? "base64" : "utf8",
      );
      emit(session.userId, {
        type: "editor-saved",
        editId,
        content,
        encoding: binary ? "base64" : "utf8",
        path: session.path,
      });
    } catch (error) {
      ctx.log.warn(
        `Failed to read external editor file: ${(error as Error).message}`,
      );
    }
  };

  /**
   * @openapi
   * /plugin-api/file-manager/local/editor/open:
   *   post:
   *     summary: Open a host file in a desktop editor
   *     description: Desktop app only. A server answers 404.
   *     tags:
   *       - File Manager
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [fileName, content]
   *             properties:
   *               fileName:
   *                 type: string
   *               content:
   *                 type: string
   *               encoding:
   *                 type: string
   *                 description: base64 for binary content
   *     responses:
   *       200: { description: Done. }
   *       400: { description: Missing or invalid parameters. }
   *       404: { description: Not the desktop app. }
   */
  app.post(
    "/local/editor/open",
    handle(async (req, userId) => {
      const { fileName, content, encoding } = req.body as Record<
        string,
        string
      >;
      const root = path.join(await ctx.files.dataDir(), "editor");
      await fsp.mkdir(root, { recursive: true });
      const editId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const dir = await fsp.mkdtemp(path.join(root, `${editId}-`));
      const filePath = path.join(dir, sanitizeFileName(fileName));
      await fsp.writeFile(
        filePath,
        Buffer.from(
          String(content || ""),
          encoding === "base64" ? "base64" : "utf8",
        ),
      );
      const stat = await fsp.stat(filePath);
      // The folder, since many editors save by putting a new file in place.
      const watcher = fs.watch(dir, { persistent: false }, () => {
        const session = editors.get(editId);
        if (!session) return;
        if (session.timer) clearTimeout(session.timer);
        session.timer = setTimeout(() => void notifySaved(editId), 500);
      });
      editors.set(editId, {
        userId,
        dir,
        path: filePath,
        watcher,
        timer: null,
        lastMtimeMs: stat.mtimeMs,
        encoding: encoding === "base64" ? "base64" : "utf8",
      });

      try {
        // The app starts the editor the person picked there, never one named
        // by the caller, and refuses a program when none is picked.
        await ctx.desktop.local.fs.openInEditor(filePath);
      } catch (error) {
        closeEditor(editId);
        throw error;
      }
      return { editId, path: filePath };
    }),
  );

  /**
   * @openapi
   * /plugin-api/file-manager/local/editor/close:
   *   post:
   *     summary: Stop watching a file opened in a desktop editor
   *     description: Desktop app only. A server answers 404.
   *     tags:
   *       - File Manager
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [editId]
   *             properties:
   *               editId:
   *                 type: string
   *     responses:
   *       200: { description: Done. }
   *       400: { description: Missing or invalid parameters. }
   *       404: { description: Not the desktop app. }
   */
  app.post(
    "/local/editor/close",
    handle(async (req, userId) => {
      const editId = String(req.body.editId);
      if (editors.get(editId)?.userId === userId) closeEditor(editId);
    }),
  );
}
