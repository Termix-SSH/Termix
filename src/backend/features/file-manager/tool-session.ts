import type { Request, Response } from "express";
import type { FeatureContext } from "../types.js";
import { allowedOnHost } from "./host-access.js";
import type { SessionLookup } from "./open-session.js";
import { sftpWithin, type SSHSession } from "./session.js";

/** What the permission, link and checksum routes need. */
export interface ToolDeps {
  ctx: FeatureContext;
  sshSessions: SessionLookup;
}

const SFTP_CALL_TIMEOUT_MS = 30_000;

/** One SFTP call that never waits forever. */
export function call<T>(
  run: (done: (error: Error | undefined | null, value?: T) => void) => void,
): Promise<T> {
  return sftpWithin(
    new Promise<T>((resolve, reject) => {
      run((error, value) => (error ? reject(error) : resolve(value as T)));
    }),
    SFTP_CALL_TIMEOUT_MS,
    "SFTP request",
  );
}

/** Aborts when the browser gives up on the request. */
export function abortWithRequest(res: Response): AbortController {
  const controller = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) controller.abort();
  });
  return controller;
}

/** The open session a request names, or null once it answered why not. */
export async function toolSession(
  { ctx, sshSessions }: ToolDeps,
  req: Request,
  res: Response,
  level?: "view" | "edit",
): Promise<SSHSession | null> {
  const session = sshSessions.get(ctx.currentActor(), req.body?.sessionId);
  if (!session?.isConnected) {
    res.status(400).json({ error: "SSH connection not established" });
    return null;
  }
  if (level && !(await allowedOnHost(ctx, session.hostId, level, res)))
    return null;
  session.lastActive = Date.now();
  return session;
}

export const hostIdsOf = (session: SSHSession): number[] =>
  session.hostId && session.hostId > 0 ? [session.hostId] : [];
