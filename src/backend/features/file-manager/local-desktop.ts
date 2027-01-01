import path from "node:path";
import express, { type Express, type Request, type Response } from "express";
import { MAX_HASH_FILES } from "../../../types/folder-sync.js";
import type { PluginWebSocketConnection } from "../../plugins/sdk/backend.js";
import type { FeatureContext } from "../types.js";
import type { LocalDeps, LocalWork } from "./local-deps.js";
import { registerLocalEditor } from "./local-editor.js";
import { registerLocalTransfers } from "./local-transfers.js";
import {
  ignoreProblem,
  localHashes,
  localTree,
  TooManyFilesError,
} from "./sync-tree.js";

// The desktop app's own disk, for the dual-pane file manager and the external
// editor. Everything here is refused outside the desktop app.

const OPEN = 1;

interface Socket {
  readyState: number;
  send: (data: string) => void;
  close: (code?: number, reason?: string) => void;
  on: (event: string, listener: (...args: never[]) => void) => unknown;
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

export function registerLocalDesktop(app: Express, ctx: FeatureContext) {
  const local = ctx.desktop.local;
  const sockets = new Map<string, Set<Socket>>();

  const emit: LocalDeps["emit"] = (userId, payload) => {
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

  const handle: LocalDeps["handle"] =
    (fn: LocalWork) => async (req: Request, res: Response) => {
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
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [path]
   *             properties:
   *               path:
   *                 type: string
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
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [parent, name]
   *             properties:
   *               parent:
   *                 type: string
   *               name:
   *                 type: string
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
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [parent, name]
   *             properties:
   *               parent:
   *                 type: string
   *               name:
   *                 type: string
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
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [path, name]
   *             properties:
   *               path:
   *                 type: string
   *               name:
   *                 type: string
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
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [paths]
   *             properties:
   *               paths:
   *                 type: array
   *                 items:
   *                   type: string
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
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [path]
   *             properties:
   *               path:
   *                 type: string
   *               root:
   *                 type: string
   *                 description: The folder it must stay in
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
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [paths]
   *             properties:
   *               paths:
   *                 type: array
   *                 items:
   *                   type: string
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
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [paths]
   *             properties:
   *               paths:
   *                 type: array
   *                 items:
   *                   type: string
   *     responses:
   *       200: { description: Done. }
   *       400: { description: Missing or invalid parameters. }
   *       404: { description: Not the desktop app. }
   */
  app.post(
    "/local/walk",
    handle(async (req) => local.fs.walk(req.body.paths)),
  );

  ctx.disposables.add(() => {
    for (const set of sockets.values()) for (const ws of set) ws.close(1001);
  });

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
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [path]
   *             properties:
   *               path:
   *                 type: string
   *               ignore:
   *                 type: array
   *                 items:
   *                   type: string
   *                 description: Names to leave out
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
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [paths]
   *             properties:
   *               paths:
   *                 type: array
   *                 items:
   *                   type: string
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
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [path]
   *             properties:
   *               path:
   *                 type: string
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
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [path]
   *             properties:
   *               path:
   *                 type: string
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

  registerLocalTransfers(app, { ctx, handle, emit });
  registerLocalEditor(app, { ctx, handle, emit });
}
