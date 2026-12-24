import express, { type Express } from "express";
import { eq } from "drizzle-orm";
import cookieParser from "cookie-parser";
import { setPluginSsh } from "./ssh.js";
import { setPluginCtx } from "./plugin-ctx.js";
import {
  flushTransferProfiles,
  setTransferProfileStore,
} from "./transfer-tuning.js";
import { registerFileListingRoutes } from "./list-routes.js";
import { registerFileContentRoutes } from "./content-routes.js";
import { registerFileOperationRoutes } from "./operation-routes.js";
import { registerFileDownloadRoutes } from "./download-routes.js";
import { registerFolderDownloadRoutes } from "./folder-download.js";
import { bindDetached } from "./detached.js";
import { registerFileActionRoutes } from "./action-routes.js";
import { registerPropertiesRoutes } from "./properties-routes.js";
import { registerExtractProgressRoutes } from "./extract-archive.js";
import { containerProtocol } from "./remote-fs/container.js";
import { ftpProtocol } from "./remote-fs/ftp.js";
import { registerRemoteRoutes } from "./remote-fs/routes.js";
import { webdavProtocol } from "./remote-fs/webdav.js";
import { smbProtocol } from "./remote-fs/smb.js";
import {
  registerBookmarkRoutes,
  type BookmarkTables,
} from "./bookmark-routes.js";
import { createFilesService } from "./service.js";
import { registerOperations } from "./operations.js";
import * as tables from "./tables.js";
import { registerLocalDesktop } from "./local-desktop.js";
import type { FeatureContext, FeatureTable } from "../types.js";

import { createSessionStore } from "./session-store.js";
import { registerConnectRoute } from "./connect-routes.js";
import { registerConnectAnswerRoutes } from "./connect-answer-routes.js";
import { registerSessionRoutes } from "./session-routes.js";
import { registerArchiveRoutes } from "./archive-routes.js";
import { registerHostTransferRoutes } from "./host-transfer-routes.js";
import { registerSyncRoutes } from "./sync-routes.js";
import { registerTaskRoutes } from "./task-routes.js";
import { HostTasks } from "./tasks.js";
import { registerToolRoutes } from "./tool-routes.js";
import { registerHexRoutes } from "./hex-routes.js";
import { registerResumableUploadRoutes } from "./resumable-upload-routes.js";
import { limitFromSetting, speedLimits } from "./speed-limit.js";

const TRANSFER_PROFILES_KEY = "transfer-profiles";

export async function activate(ctx: FeatureContext) {
  bindDetached();
  setPluginSsh(ctx.ssh);
  setPluginCtx(ctx);
  ctx.disposables.add(() => setPluginSsh(null));
  ctx.disposables.add(() => setPluginCtx(null));
  setTransferProfileStore({
    read: () => ctx.kv.get(TRANSFER_PROFILES_KEY),
    write: (value) => ctx.kv.set(TRANSFER_PROFILES_KEY, value),
  });
  ctx.disposables.add(async () => {
    await flushTransferProfiles();
    setTransferProfileStore(null);
  });

  const bookmarks: BookmarkTables = {
    recent: ctx.db.define(tables.recent),
    pinned: ctx.db.define(tables.pinned),
    shortcuts: ctx.db.define(tables.shortcuts),
    transferRecent: ctx.db.define(tables.transferRecent),
  };
  const uploads: FeatureTable<tables.UploadRow> = ctx.db.define(tables.uploads);

  speedLimits.setSource(async (userId) =>
    limitFromSetting(await ctx.settings.getUser(userId, "transferSpeedLimit")),
  );
  ctx.disposables.add(() => speedLimits.setSource(async () => 0));

  // The user row survives a password-reset data wipe (the DEK could not be
  // recovered, not that the account is gone), so a refUser() cascade never
  // fires for it. Core asks every plugin holding user data to drop its own
  // rows on this topic instead.
  ctx.events.on("user.data_wiped", (payload) => {
    const userId = (payload as { userId?: string } | undefined)?.userId;
    if (!userId) return;
    void (async () => {
      try {
        unfinished.forgetUser(userId);
        for (const table of [...Object.values(bookmarks), uploads]) {
          await ctx.db.client().delete(table).where(eq(table.userId, userId));
        }
        await ctx.db.persist();
      } catch (error) {
        ctx.log.error(
          "Failed to wipe file manager data for user",
          error as Error,
        );
      }
    })();
  });

  const store = createSessionStore(ctx);
  const { sshSessions, scheduleSessionCleanup, verifySessionOwnership } = store;

  const app = ctx.http.router({
    bodyLimit: "1gb",
  }) as unknown as Express;
  app.use(ctx.rbac.require("use") as never);
  app.use(cookieParser());
  // uploadFileChunk takes a raw octet-stream body. The browser sends 8 MiB
  // chunks, which are buffered here, so the limit stays small.
  const rawBodyParser = express.raw({
    limit: "64mb",
    type: "application/octet-stream",
  });
  app.use((req, res, next) => {
    if (req.path === "/uploadFileChunk") return rawBodyParser(req, res, next);
    next();
  });
  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  app.use((req, res, next) => {
    if (
      req.path === "/connect" ||
      req.path === "/connect-totp" ||
      req.path === "/connect-browser-sign-in"
    ) {
      return next();
    }
    const sessionId = (req.query.sessionId as string) || req.body?.sessionId;
    if (!sessionId) return next();
    const session = sshSessions[sessionId];
    if (!session) return next();
    const userId = ctx.currentActor();
    if (!userId || !verifySessionOwnership(session, userId)) {
      return res.status(403).json({ error: "Session access denied" });
    }
    next();
  });

  registerConnectRoute(app, ctx, store);
  registerConnectAnswerRoutes(app, ctx, store);
  registerSessionRoutes(app, ctx, store);
  registerFileListingRoutes(app, {
    ctx,
    sshSessions,
    verifySessionOwnership,
  });
  registerFileContentRoutes(app, { ctx, sshSessions, verifySessionOwnership });
  const unfinished = registerResumableUploadRoutes(app, {
    ctx,
    sshSessions,
    verifySessionOwnership,
    table: uploads,
  });
  registerFileOperationRoutes(app, {
    ctx,
    sshSessions,
    verifySessionOwnership,
  });
  registerFileDownloadRoutes(app, {
    ctx,
    sshSessions,
    scheduleSessionCleanup,
    verifySessionOwnership,
  });
  registerFolderDownloadRoutes(app, {
    ctx,
    sshSessions,
    verifySessionOwnership,
  });
  registerPropertiesRoutes(app, { ctx, sshSessions, verifySessionOwnership });
  registerFileActionRoutes(app, {
    ctx,
    sshSessions,
    scheduleSessionCleanup,
    verifySessionOwnership,
  });
  registerExtractProgressRoutes(app, {
    ctx,
    sshSessions,
    scheduleSessionCleanup,
    verifySessionOwnership,
  });
  const tasks = new HostTasks();
  ctx.schedule.every(10_000, () => tasks.sweep(), { id: "file-tasks" });
  ctx.disposables.add(() => tasks.stopAll());
  registerTaskRoutes(app, { ctx, sshSessions, tasks });
  registerSyncRoutes(app, { ctx, sshSessions, tasks });
  registerToolRoutes(app, { ctx, sshSessions });
  registerHexRoutes(app, { ctx, sshSessions, tasks });

  registerRemoteRoutes(app, ctx, ftpProtocol, tasks);
  registerRemoteRoutes(app, ctx, webdavProtocol, tasks);
  registerRemoteRoutes(app, ctx, smbProtocol, tasks);
  registerRemoteRoutes(app, ctx, containerProtocol(ctx), tasks);
  registerBookmarkRoutes(app, ctx, bookmarks);

  registerArchiveRoutes(app, ctx, store);
  registerHostTransferRoutes(app, ctx, store);
  registerLocalDesktop(app, ctx);

  const service = createFilesService(ctx);
  ctx.services.provide("files.sftp", service);
  registerOperations(ctx, service);

  ctx.log.info("File manager mounted at /plugin-api/file-manager");
}

export async function deactivate() {
  // Sessions are closed by the disposable registered in activate; the http
  // router, db tables and service are all disposed by core.
}
