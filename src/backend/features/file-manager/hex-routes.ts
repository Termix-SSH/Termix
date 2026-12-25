import type { Express, Request, Response } from "express";
import { findBytes, findParams, rangeParams, readRange } from "./hex.js";
import { HexError, hostByteSource } from "./hex-source.js";
import type { SSHSession } from "./session.js";
import type { HostTasks } from "./tasks.js";
import type { FeatureContext } from "../types.js";

export function registerHexRoutes(
  app: Express,
  {
    ctx,
    sshSessions,
    tasks,
  }: {
    ctx: FeatureContext;
    sshSessions: Record<string, SSHSession>;
    tasks: HostTasks;
  },
): void {
  /**
   * Who owns the session is checked for every route with a sessionId. These
   * only read, so they need no more than opening the file does.
   */
  function usable(
    res: Response,
    sessionId: unknown,
    path: unknown,
  ): { session: SSHSession; path: string } | null {
    const session = sshSessions[String(sessionId ?? "")];
    if (!session?.isConnected) {
      res.status(400).json({ error: "SSH connection not established" });
      return null;
    }
    if (typeof path !== "string" || !path || path.includes("\0")) {
      res.status(400).json({ error: "File path is required" });
      return null;
    }
    session.lastActive = Date.now();
    return { session, path };
  }

  const refuse = (res: Response, error: unknown) => {
    if (error instanceof HexError) {
      return res.status(error.status).json({
        error: error.message,
        ...(error.status === 403 ? { needsSudo: true } : {}),
        ...(error.status === 404 ? { fileNotFound: true } : {}),
      });
    }
    ctx.log.error("Could not read a part of a file", error as Error);
    return res.status(500).json({ error: "Could not read the file" });
  };

  /**
   * @openapi
   * /plugin-api/file-manager/readRange:
   *   get:
   *     summary: Read a part of a file
   *     description: Returns up to 256 KB from any offset, without reading what comes before, for the hex view.
   *     tags: [File Manager]
   *     parameters:
   *       - { in: query, name: sessionId, required: true, schema: { type: string } }
   *       - { in: query, name: path, required: true, schema: { type: string } }
   *       - { in: query, name: offset, required: true, schema: { type: integer } }
   *       - { in: query, name: length, required: true, schema: { type: integer } }
   *     responses:
   *       200: { description: "The file size and the bytes as base64." }
   *       400: { description: Bad session, path, offset or length. }
   *       403: { description: Session, host or file access denied. }
   *       404: { description: File not found. }
   */
  app.get("/readRange", async (req: Request, res: Response) => {
    const range = rangeParams(req.query);
    if (!range) {
      return res.status(400).json({ error: "Offset and length are required" });
    }
    const found = usable(res, req.query.sessionId, req.query.path);
    if (!found) return;
    try {
      const source = await hostByteSource(found.session, found.path);
      res.json(await readRange(source, range.offset, range.length));
    } catch (error) {
      refuse(res, error);
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/findBytes:
   *   post:
   *     summary: Find bytes in a file
   *     description: Reads the file from an offset until the bytes appear. Progress and the match are read with tasks/poll, and tasks/stop ends it.
   *     tags: [File Manager]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               sessionId: { type: string }
   *               path: { type: string }
   *               from: { type: integer }
   *               bytes: { type: string, description: "1 to 256 bytes as base64" }
   *     responses:
   *       200: { description: The id of the search task. }
   *       400: { description: Bad session, path or bytes. }
   *       403: { description: Session, host or file access denied. }
   *       404: { description: File not found. }
   */
  app.post("/findBytes", async (req: Request, res: Response) => {
    const search = findParams(req.body);
    if (!search) return res.status(400).json({ error: "Nothing to find" });
    const found = usable(res, req.body.sessionId, req.body.path);
    if (!found) return;
    try {
      const source = await hostByteSource(found.session, found.path);
      const taskId = tasks.start(
        ctx.currentActor()!,
        req.body.sessionId,
        (task) => findBytes(task, source, search.needle, search.from),
      );
      res.json({ taskId });
    } catch (error) {
      refuse(res, error);
    }
  });
}
