import type { Express, Response } from "express";
import { trackConnection } from "../../../hosts/open-connections.js";
import type { FeatureContext } from "../../types.js";
import { OwnedSessions } from "../owned-sessions.js";
import type { HostTasks } from "../tasks.js";
import { RemoteStopError, RemoteTakenError } from "./limits.js";
import type { RemoteFs } from "./types.js";

const IDLE_MS = 30 * 60 * 1000;

export interface RemoteSession {
  fs: RemoteFs;
  userId: string;
  hostId: number;
  /** Work that runs on it. It is never closed for being idle meanwhile. */
  busy: number;
  timeout?: NodeJS.Timeout;
  /** Stops watching whether they may still use the host. */
  untrack?: () => void;
}

/** What the routes of one protocol share. */
export interface RemoteRoutes {
  app: Express;
  ctx: FeatureContext;
  /** The path of a route of this protocol. */
  at: (path: string) => string;
  label: string;
  sessions: RemoteSessions;
  tasks: HostTasks;
}

/** The open sessions of one protocol. */
export class RemoteSessions {
  private readonly held = new OwnedSessions<RemoteSession>();

  constructor(
    private readonly ctx: FeatureContext,
    private readonly label: string,
  ) {
    ctx.disposables.add(() => {
      for (const session of this.held.all()) this.close(session);
    });
  }

  /** The acting person's session, unless its server went away. */
  find(id: unknown): RemoteSession | undefined {
    const session = this.held.get(this.ctx.currentActor(), id);
    if (!session?.fs.closed) return session;
    this.close(session);
    return undefined;
  }

  /** The same, or null once it answered why not. */
  require(id: unknown, res: Response): RemoteSession | null {
    if (!this.ctx.currentActor()) {
      res.status(401).json({ error: "Authentication required" });
      return null;
    }
    if (typeof id !== "string" || !id) {
      res.status(400).json({ error: "Session ID is required" });
      return null;
    }
    const session = this.find(id);
    if (!session) {
      res
        .status(400)
        .json({ error: `${this.label} connection not established` });
      return null;
    }
    this.touch(session);
    return session;
  }

  /** Takes a connection that just logged in as the session with this id. */
  add(id: string, userId: string, fs: RemoteFs, hostId: number): void {
    const old = this.held.get(userId, id);
    if (old) this.close(old);
    const session: RemoteSession = { fs, userId, hostId, busy: 0 };
    this.held.set(id, session);
    session.untrack = trackConnection(
      hostId,
      () => this.close(session),
      userId,
    );
    this.touch(session);
  }

  close(session: RemoteSession): void {
    clearTimeout(session.timeout);
    session.untrack?.();
    this.held.drop(session);
    try {
      session.fs.close();
    } catch {
      // Already gone.
    }
  }

  /** Runs work on a session and keeps it open until that is done. */
  async use<T>(
    session: RemoteSession,
    work: (fs: RemoteFs) => Promise<T>,
  ): Promise<T> {
    session.busy++;
    clearTimeout(session.timeout);
    try {
      return await work(session.fs);
    } finally {
      session.busy--;
      if (!session.fs.closed) this.touch(session);
    }
  }

  /** Starts the idle time again. */
  private touch(session: RemoteSession): void {
    clearTimeout(session.timeout);
    if (session.busy > 0) return;
    session.timeout = setTimeout(() => this.close(session), IDLE_MS);
  }
}

/**
 * Says why it failed only in our own words (a limit, a server that took too
 * long). What a server or library said stays out of the answer.
 */
export function refuse(
  res: Response,
  error: unknown,
  status: 500 | 502 = 500,
): void {
  if (error instanceof RemoteTakenError) {
    res.status(409).json({ error: error.message });
  } else if (error instanceof RemoteStopError) {
    res.status(422).json({ error: error.message });
  } else res.status(status).json({});
}
