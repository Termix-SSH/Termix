import type { Request, Response } from "express";
import { ExpiringMap } from "../../../utils/expiring-map.js";
import { isEntryName, isFullPath } from "../open-session.js";
import { trimEnd } from "../trim.js";
import { RemoteStopError } from "./limits.js";
import { refuse, type RemoteRoutes } from "./sessions.js";
import { joinPath, parentOf } from "./types.js";

/** The path of one thing below the top folder, or null for anything else. */
export function entryPath(value: unknown): string | null {
  if (!isFullPath(value)) return null;
  const path = trimEnd(value);
  return path.slice(1).split("/").every(isEntryName) ? path : null;
}

/** New folders, delete, rename and move. */
export function registerChangeRoutes({
  app,
  at,
  sessions,
}: RemoteRoutes): void {
  app.post(at("/createFolder"), async (req, res) => {
    const session = sessions.require(req.body?.sessionId, res);
    if (!session) return;
    const { path, folderName } = req.body;
    if (!isFullPath(path) || !isEntryName(folderName)) {
      return res
        .status(400)
        .json({ error: "Path and folder name are required" });
    }
    try {
      const full = joinPath(path, folderName);
      await sessions.use(session, (fs) => fs.mkdir(full));
      res.json({ message: "Folder created successfully", path: full });
    } catch (error) {
      refuse(res, error);
    }
  });

  app.delete(at("/deleteItem"), async (req, res) => {
    const session = sessions.require(req.body?.sessionId, res);
    if (!session) return;
    const path = entryPath(req.body.path);
    if (!path) return res.status(400).json({ error: "Path is required" });
    try {
      await sessions.use(session, (fs) =>
        fs.remove(path, req.body.isDirectory === true),
      );
      res.json({ message: "Item deleted successfully", path });
    } catch (error) {
      refuse(res, error);
    }
  });

  const cancelled = new ExpiringMap<true>(10 * 60_000, 1000);
  const cancelKey = (userId: string, body: Record<string, unknown>) =>
    typeof body.opId === "string" && body.opId.length <= 100
      ? JSON.stringify([userId, body.sessionId, body.opId])
      : "";

  app.post(at("/deleteItems"), async (req, res) => {
    const session = sessions.require(req.body?.sessionId, res);
    if (!session) return;
    const { paths, directories } = req.body as Record<string, unknown>;
    if (
      !Array.isArray(paths) ||
      paths.length === 0 ||
      !paths.every((path) => typeof path === "string" && path)
    ) {
      return res.status(400).json({ error: "paths must be non-empty strings" });
    }
    const folders = new Set<unknown>(
      Array.isArray(directories) ? directories : [],
    );
    const key = cancelKey(session.userId, req.body);
    const results: Array<{ path: string; error?: string }> = [];
    const removeOne = async (asked: string): Promise<string | undefined> => {
      if (key && cancelled.get(key)) return "Cancelled";
      const path = entryPath(asked);
      if (!path) return "This path cannot be deleted";
      try {
        await sessions.use(session, (fs) =>
          fs.remove(path, folders.has(asked)),
        );
        return undefined;
      } catch (error) {
        return error instanceof RemoteStopError
          ? error.message
          : "Could not delete item";
      }
    };
    for (const path of new Set(paths as string[])) {
      const error = await removeOne(path);
      results.push(error ? { path, error } : { path });
    }
    if (key) cancelled.delete(key);
    res.json({ results });
  });

  app.post(at("/deleteItems/cancel"), (req, res) => {
    const session = sessions.require(req.body?.sessionId, res);
    if (!session) return;
    const key = cancelKey(session.userId, req.body);
    if (key) cancelled.set(key, true);
    res.json({ status: "success" });
  });

  async function renameTo(req: Request, res: Response, target: unknown) {
    const session = sessions.require(req.body?.sessionId, res);
    if (!session) return;
    const oldPath = entryPath(req.body.oldPath);
    const newPath = entryPath(target);
    if (!oldPath || !newPath) {
      return void res
        .status(400)
        .json({ error: "Old and new paths are required" });
    }
    if (newPath.startsWith(`${oldPath}/`)) {
      return void res
        .status(422)
        .json({ error: "A folder can't be moved into itself" });
    }
    try {
      await sessions.use(session, (fs) => fs.rename(oldPath, newPath));
      res.json({ message: "Item renamed successfully", oldPath, newPath });
    } catch (error) {
      refuse(res, error);
    }
  }

  app.put(at("/renameItem"), (req, res) => {
    const { oldPath, newName } = req.body ?? {};
    const from = entryPath(oldPath);
    if (!from || !isEntryName(newName)) {
      return void res
        .status(400)
        .json({ error: "Old path and a new name are required" });
    }
    return renameTo(req, res, joinPath(parentOf(from), newName));
  });

  app.put(at("/moveItem"), (req, res) => renameTo(req, res, req.body?.newPath));
}
