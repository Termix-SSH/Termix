import { once } from "node:events";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { Readable, type Writable } from "node:stream";
import express, { type Express, type Request, type Response } from "express";
import { MAX_HASH_FILES } from "../../../types/folder-sync.js";
import {
  ignoreProblem,
  localHashes,
  localTree,
  TooManyFilesError,
} from "./sync-tree.js";
import { trimEnd } from "./trim.js";
import type {
  PluginLocalResponse,
  PluginWebSocketConnection,
} from "../../plugins/sdk/backend.js";
import type { FeatureContext } from "../types.js";

// The desktop app's own disk, for the dual-pane file manager and the external
// editor. Everything here is refused outside the desktop app. The plugin
// process is fenced like on a server: the user's files go through
// ctx.desktop.local, and the editor's temp copy lives in the plugin's own data
// folder.

const PROGRESS_INTERVAL_MS = 150;
const OPEN = 1;

// Extensions the OS would run rather than open in an editor. With no editor
// configured the temp copy is opened by the OS, and its name comes from the
// remote server.
const LAUNCHABLE_EXTENSIONS = new Set([
  "application",
  "appref-ms",
  "bat",
  "chm",
  "cmd",
  "com",
  "cpl",
  "exe",
  "gadget",
  "hta",
  "inf",
  "jar",
  "js",
  "jse",
  "library-ms",
  "lnk",
  "msc",
  "msi",
  "msp",
  "mst",
  "pif",
  "ps1",
  "psd1",
  "psm1",
  "py",
  "pyw",
  "reg",
  "scf",
  "scr",
  "search-ms",
  "settingcontent-ms",
  "url",
  "vbe",
  "vbs",
  "ws",
  "wsf",
  "wsh",
  "xll",
  "app",
  "command",
  "pkg",
  "terminal",
  "tool",
  "workflow",
  "appimage",
  "desktop",
  "run",
  "sh",
]);

export function isLaunchableFileName(fileName: unknown): boolean {
  // Windows drops trailing dots and spaces, so "a.exe. " is saved as a.exe.
  const name = trimEnd(path.basename(String(fileName || "")), ". ");
  return LAUNCHABLE_EXTENSIONS.has(path.extname(name).slice(1).toLowerCase());
}

export function sanitizeFileName(fileName: unknown): string {
  const baseName = path.basename(String(fileName || "file"));

  return baseName.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_") || "file";
}

// The two streaming routes a transfer may call.
export const TRANSFER_ROUTES = Object.freeze({
  uploadFileStream: "/uploadFileStream",
  downloadFileStream: "/downloadFileStream",
});

const DEVICE_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

interface Socket {
  readyState: number;
  send: (data: string) => void;
  close: (code?: number, reason?: string) => void;
  on: (event: string, listener: (...args: never[]) => void) => unknown;
}

interface ActiveTransfer {
  userId: string;
  abort: () => void;
}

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

function fail(error: unknown): {
  success: false;
  error: string;
  code?: string;
} {
  const e = error as { message?: string; code?: string };
  return {
    success: false,
    error: e?.message ? e.message : String(error),
    code: e?.code,
  };
}

function describeHttpError(statusCode: number, bodyText: string): string {
  try {
    const parsed = JSON.parse(bodyText);
    if (parsed && typeof parsed.error === "string") return parsed.error;
    if (parsed && typeof parsed.message === "string") return parsed.message;
  } catch {
    // not JSON
  }
  return bodyText?.trim() || `Request failed with status ${statusCode}`;
}

export function registerLocalDesktop(app: Express, ctx: FeatureContext) {
  const local = ctx.desktop.local;
  const activeTransfers = new Map<string, ActiveTransfer>();
  const editors = new Map<string, EditorSession>();
  const sockets = new Map<string, Set<Socket>>();

  const emit = (userId: string, payload: Record<string, unknown>) => {
    const text = JSON.stringify(payload);
    for (const ws of sockets.get(userId) ?? []) {
      if (ws.readyState === OPEN) ws.send(text);
    }
  };

  ctx.ws.route(
    "/local-events",
    async (connection: PluginWebSocketConnection) => {
      const ws = connection.socket as Socket;
      if (!connection.userId || !(await local.available())) {
        ws.close(1008, "Desktop only");
        return;
      }
      const userId = connection.userId;
      let set = sockets.get(userId);
      if (!set) sockets.set(userId, (set = new Set()));
      const mine = set;
      mine.add(ws);
      ws.on("close", (() => {
        mine.delete(ws);
        if (mine.size === 0) sockets.delete(userId);
      }) as never);
    },
  );

  const desktopOnly = async (
    _req: Request,
    res: Response,
    next: () => void,
  ) => {
    if (!(await local.available())) {
      res.status(404).json({ error: "Only available in the desktop app" });
      return;
    }
    next();
  };

  const handle =
    (
      fn: (
        req: Request,
        userId: string,
        res: Response,
      ) => Promise<object | void>,
    ) =>
    async (req: Request, res: Response) => {
      try {
        const userId = ctx.currentActor();
        if (!userId) {
          res.status(401).json({ error: "Authentication required" });
          return;
        }
        res.json({ success: true, ...((await fn(req, userId, res)) ?? {}) });
      } catch (error) {
        res.json(fail(error));
      }
    };

  app.use("/local", desktopOnly as never, express.json({ limit: "64mb" }));

  /**
   * @openapi
   * /plugin-api/file-manager/local/home:
   *   get:
   *     summary: The desktop user's home folder
   *     description: Desktop app only. A server answers 404.
   *     tags:
   *       - File Manager
   *     responses:
   *       200: { description: Done. }
   *       400: { description: Missing or invalid parameters. }
   *       404: { description: Not the desktop app. }
   */
  app.get(
    "/local/home",
    handle(async () => {
      const info = await local.info();
      return {
        home: info.home,
        separator: info.separator,
        platform: info.platform,
      };
    }),
  );
  /**
   * @openapi
   * /plugin-api/file-manager/local/list:
   *   post:
   *     summary: List a folder on this computer
   *     description: Desktop app only. A server answers 404.
   *     tags:
   *       - File Manager
   *     responses:
   *       200: { description: Done. }
   *       400: { description: Missing or invalid parameters. }
   *       404: { description: Not the desktop app. }
   */
  app.post(
    "/local/list",
    handle(async (req) => local.fs.list(req.body.path)),
  );
  /**
   * @openapi
   * /plugin-api/file-manager/local/mkdir:
   *   post:
   *     summary: Create a folder on this computer
   *     description: Desktop app only. A server answers 404.
   *     tags:
   *       - File Manager
   *     responses:
   *       200: { description: Done. }
   *       400: { description: Missing or invalid parameters. }
   *       404: { description: Not the desktop app. }
   */
  app.post(
    "/local/mkdir",
    handle(async (req) => ({
      path: await local.fs.mkdir(req.body.parent, req.body.name),
    })),
  );
  /**
   * @openapi
   * /plugin-api/file-manager/local/create-file:
   *   post:
   *     summary: Create an empty file on this computer
   *     description: Desktop app only. A server answers 404.
   *     tags:
   *       - File Manager
   *     responses:
   *       200: { description: Done. }
   *       400: { description: Missing or invalid parameters. }
   *       404: { description: Not the desktop app. }
   */
  app.post(
    "/local/create-file",
    handle(async (req) => ({
      path: await local.fs.createFile(req.body.parent, req.body.name),
    })),
  );
  /**
   * @openapi
   * /plugin-api/file-manager/local/rename:
   *   post:
   *     summary: Rename a file or folder on this computer
   *     description: Desktop app only. A server answers 404.
   *     tags:
   *       - File Manager
   *     responses:
   *       200: { description: Done. }
   *       400: { description: Missing or invalid parameters. }
   *       404: { description: Not the desktop app. }
   */
  app.post(
    "/local/rename",
    handle(async (req) => ({
      path: await local.fs.rename(req.body.path, req.body.name),
    })),
  );
  /**
   * @openapi
   * /plugin-api/file-manager/local/trash:
   *   post:
   *     summary: Move files on this computer to the trash
   *     description: Desktop app only. A server answers 404.
   *     tags:
   *       - File Manager
   *     responses:
   *       200: { description: Done. }
   *       400: { description: Missing or invalid parameters. }
   *       404: { description: Not the desktop app. }
   */
  app.post(
    "/local/trash",
    handle(async (req) => local.fs.trash(req.body.paths)),
  );
  /**
   * @openapi
   * /plugin-api/file-manager/local/ensure-dir:
   *   post:
   *     summary: Create a folder on this computer if it is missing
   *     description: Desktop app only. A server answers 404.
   *     tags:
   *       - File Manager
   *     responses:
   *       200: { description: Done. }
   *       400: { description: Missing or invalid parameters. }
   *       404: { description: Not the desktop app. }
   */
  app.post(
    "/local/ensure-dir",
    handle(async (req) => ({
      path: await local.fs.ensureDir(req.body.path, req.body.root),
    })),
  );
  /**
   * @openapi
   * /plugin-api/file-manager/local/exists:
   *   post:
   *     summary: Which of the given paths exist on this computer
   *     description: Desktop app only. A server answers 404.
   *     tags:
   *       - File Manager
   *     responses:
   *       200: { description: Done. }
   *       400: { description: Missing or invalid parameters. }
   *       404: { description: Not the desktop app. }
   */
  app.post(
    "/local/exists",
    handle(async (req) => ({
      existing: await local.fs.exists(req.body.paths),
    })),
  );
  /**
   * @openapi
   * /plugin-api/file-manager/local/walk:
   *   post:
   *     summary: List every file under the given paths on this computer
   *     description: Desktop app only. A server answers 404.
   *     tags:
   *       - File Manager
   *     responses:
   *       200: { description: Done. }
   *       400: { description: Missing or invalid parameters. }
   *       404: { description: Not the desktop app. }
   */
  app.post(
    "/local/walk",
    handle(async (req) => local.fs.walk(req.body.paths)),
  );

  const gone = (res: Response): AbortSignal => {
    const controller = new AbortController();
    res.once("close", () => {
      if (!res.writableEnded) controller.abort();
    });
    return controller.signal;
  };

  /**
   * @openapi
   * /plugin-api/file-manager/local/tree:
   *   post:
   *     summary: List a folder on this computer for a folder sync
   *     description: Desktop app only. A server answers 404. Gives the type, size and time of everything in the folder. Links are listed and not followed.
   *     tags:
   *       - File Manager
   *     responses:
   *       200: { description: Done. }
   *       400: { description: Missing or invalid parameters. }
   *       404: { description: Not the desktop app. }
   */
  app.post(
    "/local/tree",
    handle(async (req, _userId, res) => {
      const ignore = req.body.ignore ?? [];
      const problem = ignoreProblem(ignore);
      if (problem) throw new Error(problem);
      try {
        return await localTree(req.body.path, ignore, gone(res));
      } catch (error) {
        if (error instanceof TooManyFilesError) {
          throw Object.assign(new Error("Too many files"), { code: "tooMany" });
        }
        throw error;
      }
    }),
  );
  /**
   * @openapi
   * /plugin-api/file-manager/local/hashes:
   *   post:
   *     summary: SHA-256 of files on this computer, for a folder sync
   *     description: Desktop app only. A server answers 404.
   *     tags:
   *       - File Manager
   *     responses:
   *       200: { description: Done. }
   *       400: { description: Missing or invalid parameters. }
   *       404: { description: Not the desktop app. }
   */
  app.post(
    "/local/hashes",
    handle(async (req, _userId, res) => {
      const { paths } = req.body as { paths?: unknown };
      if (
        !Array.isArray(paths) ||
        paths.length > MAX_HASH_FILES ||
        !paths.every((p) => typeof p === "string" && path.isAbsolute(p))
      ) {
        throw new Error("Full file paths are required");
      }
      return { hashes: await localHashes(paths, gone(res)) };
    }),
  );
  /**
   * @openapi
   * /plugin-api/file-manager/local/reveal:
   *   post:
   *     summary: Show a file in Explorer or Finder
   *     description: Desktop app only. A server answers 404.
   *     tags:
   *       - File Manager
   *     responses:
   *       200: { description: Done. }
   *       400: { description: Missing or invalid parameters. }
   *       404: { description: Not the desktop app. }
   */
  app.post(
    "/local/reveal",
    handle(async (req) => {
      await local.fs.reveal(req.body.path);
    }),
  );
  /**
   * @openapi
   * /plugin-api/file-manager/local/open:
   *   post:
   *     summary: Open a file with its default app
   *     description: Desktop app only. A server answers 404.
   *     tags:
   *       - File Manager
   *     responses:
   *       200: { description: Done. }
   *       400: { description: Missing or invalid parameters. }
   *       404: { description: Not the desktop app. }
   */
  app.post(
    "/local/open",
    handle(async (req) => {
      await local.fs.open(req.body.path);
    }),
  );

  // Progress for the owner's transfers, throttled.
  const progressReporter = (userId: string, transferId: string) => {
    let lastSentAt = 0;
    return (transferred: number, total?: number, force = false) => {
      const now = Date.now();
      if (!force && now - lastSentAt < PROGRESS_INTERVAL_MS) return;
      lastSentAt = now;
      emit(userId, { type: "progress", transferId, transferred, total });
    };
  };

  function resolveTransfer(
    body: Record<string, unknown>,
    route: keyof typeof TRANSFER_ROUTES,
  ) {
    const origin = body.origin;
    if (origin !== "local" && origin !== "remote") {
      throw new Error(`Unknown transfer origin: ${String(origin)}`);
    }
    const deviceId = body.deviceId;
    const headers: Record<string, string> = {};
    if (deviceId !== undefined && deviceId !== null && deviceId !== "") {
      if (typeof deviceId !== "string" || !DEVICE_ID_PATTERN.test(deviceId)) {
        throw new Error("Invalid device id");
      }
      headers["X-Termix-Device-ID"] = deviceId;
    }
    return {
      origin: origin as "local" | "remote",
      headers,
      subPath: TRANSFER_ROUTES[route],
    };
  }

  async function readText(response: PluginLocalResponse): Promise<string> {
    return response.text().catch(() => "");
  }

  /**
   * @openapi
   * /plugin-api/file-manager/local/upload:
   *   post:
   *     summary: Copy a file from this computer to a host
   *     description: Desktop app only. A server answers 404.
   *     tags:
   *       - File Manager
   *     responses:
   *       200: { description: Done. }
   *       400: { description: Missing or invalid parameters. }
   *       404: { description: Not the desktop app. }
   */
  app.post(
    "/local/upload",
    handle(async (req, userId) => {
      const body = req.body as Record<string, unknown>;
      const transferId = String(body.transferId ?? "");
      const localPath = String(body.localPath ?? "");
      if (!transferId || !localPath) {
        throw new Error("Missing upload parameters");
      }
      const { origin, headers, subPath } = resolveTransfer(
        body,
        "uploadFileStream",
      );

      const { stream: fileStream, size } = await local.fs.openRead(localPath);
      const boundary = `----TermixLocalUpload${Date.now()}${Math.random()
        .toString(36)
        .slice(2)}`;
      const safeName = String(body.fileName || path.basename(localPath))
        .replace(/[\r\n]/g, " ")
        .replace(/"/g, "%22");
      let preamble = "";
      for (const [key, value] of Object.entries(
        (body.fields as Record<string, unknown>) ?? {},
      )) {
        if (value === undefined || value === null) continue;
        preamble +=
          `--${boundary}\r\n` +
          `Content-Disposition: form-data; name="${key.replace(/["\r\n]/g, "")}"\r\n\r\n` +
          `${String(value)}\r\n`;
      }
      preamble +=
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="file"; filename="${safeName}"\r\n` +
        `Content-Type: application/octet-stream\r\n\r\n`;

      const report = progressReporter(userId, transferId);
      const controller = new AbortController();
      const source = fileStream as unknown as Readable;
      activeTransfers.set(transferId, {
        userId,
        abort: () => {
          controller.abort();
          source.destroy();
        },
      });

      let sent = 0;
      async function* multipart() {
        yield Buffer.from(preamble, "utf8");
        for await (const chunk of source as AsyncIterable<Buffer>) {
          sent += chunk.length;
          report(sent, size);
          yield chunk;
        }
        yield Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
      }

      try {
        const response = await local.pluginFetch(origin, subPath, {
          method: "POST",
          headers: {
            ...headers,
            "Content-Type": `multipart/form-data; boundary=${boundary}`,
          },
          body: Readable.from(multipart()),
          signal: controller.signal,
        });
        const text = await readText(response);
        if (!response.ok) {
          throw new Error(describeHttpError(response.status, text));
        }
        report(size, size, true);
        return { bytes: size };
      } catch (error) {
        source.destroy();
        if (controller.signal.aborted) throw new Error("Transfer cancelled");
        throw error;
      } finally {
        activeTransfers.delete(transferId);
      }
    }),
  );

  /**
   * @openapi
   * /plugin-api/file-manager/local/download:
   *   post:
   *     summary: Copy a file from a host to this computer
   *     description: Desktop app only. A server answers 404.
   *     tags:
   *       - File Manager
   *     responses:
   *       200: { description: Done. }
   *       400: { description: Missing or invalid parameters. }
   *       404: { description: Not the desktop app. }
   */
  app.post(
    "/local/download",
    handle(async (req, userId) => {
      const body = req.body as Record<string, unknown>;
      const transferId = String(body.transferId ?? "");
      const destPath = String(body.destPath ?? "");
      if (!transferId || !destPath) {
        throw new Error("Missing download parameters");
      }
      const { origin, headers, subPath } = resolveTransfer(
        body,
        "downloadFileStream",
      );

      const download = await local.fs.openDownload({
        rootPath: String(body.rootPath ?? ""),
        destPath,
        transferId,
        overwrite: body.overwrite === true,
      });

      const report = progressReporter(userId, transferId);
      const controller = new AbortController();
      activeTransfers.set(transferId, {
        userId,
        abort: () => controller.abort(),
      });

      try {
        const response = await local.pluginFetch(origin, subPath, {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify(body.body ?? {}),
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(
            describeHttpError(response.status, await readText(response)),
          );
        }
        const total =
          Number(response.headers.get("content-length")) ||
          Number(body.expectedSize) ||
          undefined;
        let received = 0;
        const sink = download.stream as unknown as Writable;
        if (response.body) {
          for await (const chunk of response.body) {
            received += chunk.length;
            if (!sink.write(chunk)) {
              await once(sink, "drain", { signal: controller.signal });
            }
            report(received, total);
          }
        }
        report(received, total ?? received, true);
        const published = await download.publish();
        const modified = Number(body.modified);
        if (body.modified !== undefined && Number.isFinite(modified)) {
          await fsp
            .utimes(published, new Date(), new Date(modified))
            .catch(() => {});
        }
        return { path: published };
      } catch (error) {
        await download.abort();
        if (controller.signal.aborted) throw new Error("Transfer cancelled");
        throw error;
      } finally {
        activeTransfers.delete(transferId);
      }
    }),
  );

  /**
   * @openapi
   * /plugin-api/file-manager/local/cancel:
   *   post:
   *     summary: Stop a running copy
   *     description: Desktop app only. A server answers 404.
   *     tags:
   *       - File Manager
   *     responses:
   *       200: { description: Done. }
   *       400: { description: Missing or invalid parameters. }
   *       404: { description: Not the desktop app. }
   */
  app.post(
    "/local/cancel",
    handle(async (req, userId) => {
      const state = activeTransfers.get(String(req.body.transferId));
      if (!state || state.userId !== userId) return { cancelled: false };
      state.abort();
      return { cancelled: true };
    }),
  );

  // External editor: a temp copy opened in the user's editor. Saves come back
  // over the events socket.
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
    for (const state of activeTransfers.values()) state.abort();
    for (const set of sockets.values()) for (const ws of set) ws.close(1001);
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
      // The app starts the editor the person picked there, never one named
      // by the caller, and refuses a program when none is picked.
      const openInEditor = (
        local.fs as { openInEditor?: (filePath: string) => Promise<void> }
      ).openInEditor;
      if (typeof openInEditor !== "function") {
        throw new Error("Update Termix to open files in an external editor");
      }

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
      const watcher = fs.watch(filePath, { persistent: false }, () => {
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
        await openInEditor.call(local.fs, filePath);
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
