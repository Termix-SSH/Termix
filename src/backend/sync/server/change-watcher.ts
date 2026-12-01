import type { NextFunction, Request, Response } from "express";
import { markChanged } from "./feed.js";
import { forgetSharing, markWrittenBy } from "./sharing.js";
import { notifyLocalWrite } from "./write-listeners.js";

const READS = new Set(["GET", "HEAD", "OPTIONS"]);

const GLOBAL_PATH_PREFIXES = [
  "/rbac",
  "/users/admin",
  "/users/make-admin",
  "/users/remove-admin",
  "/host/share",
  "/database/restore",
  "/encryption/",
  "/plugins",
  "/plugin-api",
  "/version/",
];

interface SyncWatcherRequest extends Request {
  userId?: string;
  actingAdminUserId?: string;
}

export function isGlobalChangePath(path: string): boolean {
  for (const prefix of GLOBAL_PATH_PREFIXES) {
    if (
      path === prefix ||
      path.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`) ||
      (prefix === "/users/admin" && path.startsWith("/users/admin-"))
    ) {
      return true;
    }
  }
  return /(?:^|\/)share(?:\/|$)/.test(path);
}

/**
 * Any successful write may change what a linked desktop should have, so it
 * nudges the change feed. Sync's own pushes reconcile themselves.
 *
 * A write by a user who shares nothing marks only that user dirty, so one
 * user's activity does not reconcile every online user. Shared data, RBAC,
 * admin and unauthenticated writes wake everyone.
 */
export function syncChangeWatcher(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (!READS.has(req.method) && !req.path.startsWith("/sync/")) {
    const authReq = req as SyncWatcherRequest;
    res.on("finish", () => {
      if (res.statusCode >= 400) return;
      const userId = authReq.userId;
      if (!userId || isGlobalChangePath(req.path)) {
        forgetSharing();
        markChanged();
      } else {
        void markWrittenBy(userId);
        if (authReq.actingAdminUserId && authReq.actingAdminUserId !== userId) {
          void markWrittenBy(authReq.actingAdminUserId);
        }
      }
      notifyLocalWrite();
    });
  }
  next();
}
