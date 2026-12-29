import type { Response } from "express";
import type { FeatureContext } from "../types.js";
import type { SSHSession } from "./session.js";

/** What the routes that work on an open session need. */
export interface SessionDeps {
  ctx: FeatureContext;
  sshSessions: Record<string, SSHSession>;
  verifySessionOwnership: (session: SSHSession, userId: string) => boolean;
}

/** The open session a request names, or null once it answered why not. */
export function openSession(
  { ctx, sshSessions, verifySessionOwnership }: SessionDeps,
  sessionId: unknown,
  res: Response,
  notOpen = "SSH connection not established",
): SSHSession | null {
  if (!sessionId) {
    res.status(400).json({ error: "Session ID is required" });
    return null;
  }
  const session = sshSessions[String(sessionId)];
  if (!session?.isConnected) {
    res.status(400).json({ error: notOpen });
    return null;
  }
  const userId = ctx.currentActor();
  if (!userId || !verifySessionOwnership(session, userId)) {
    res.status(403).json({ error: "Session access denied" });
    return null;
  }
  session.lastActive = Date.now();
  return session;
}

/** One path segment: no slash, and not the folder itself or its parent. */
export const isEntryName = (name: unknown): name is string =>
  typeof name === "string" &&
  name !== "" &&
  name !== "." &&
  name !== ".." &&
  !/[/\0]/.test(name);

export const isFullPath = (value: unknown): value is string =>
  typeof value === "string" && value.startsWith("/") && !value.includes("\0");

export const joinPath = (folder: string, name: string): string =>
  folder.endsWith("/") ? folder + name : `${folder}/${name}`;
