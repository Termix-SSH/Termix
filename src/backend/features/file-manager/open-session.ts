import type { Response } from "express";
import type { FeatureContext } from "../types.js";
import type { OwnedSessions } from "./owned-sessions.js";
import type { SSHSession } from "./session.js";

/** How a route finds a session of the person who asks. */
export type SessionLookup = Pick<OwnedSessions<SSHSession>, "get">;

/** What the routes that work on an open session need. */
export interface SessionDeps {
  ctx: FeatureContext;
  sshSessions: SessionLookup;
}

/** The open session a request names, or null once it answered why not. */
export function openSession(
  { ctx, sshSessions }: SessionDeps,
  sessionId: unknown,
  res: Response,
  notOpen = "SSH connection not established",
): SSHSession | null {
  if (!sessionId) {
    res.status(400).json({ error: "Session ID is required" });
    return null;
  }
  const session = sshSessions.get(ctx.currentActor(), sessionId);
  if (!session?.isConnected) {
    res.status(400).json({ error: notOpen });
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
