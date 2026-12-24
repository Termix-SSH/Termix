import type { Client } from "ssh2";
import type { PluginSchedule } from "../../plugins/sdk/backend.js";
import type { ContainerRuntime } from "./container-runtime.js";
import { MAX_OUTPUT_BYTES } from "./stack-io.js";
import { prepareExec, type DockerCli } from "./docker-cli.js";
import { type FeatureLogger } from "../shared/logger.js";
import { collectExec } from "../shared/exec.js";
import { countSessions } from "../../metrics/registry.js";
import { getErrorMessage } from "../../utils/error-message.js";

const SESSION_IDLE_MS = 60 * 60 * 1000;
const PENDING_SWEEP_MS = 60 * 1000;

/** A live SSH connection behind the Docker panel, owned by one user. */
export interface DockerSession {
  id: string;
  client: Client;
  dispose: () => void;
  hostId: number;
  userId: string;
  runtime: ContainerRuntime;
  /** The host's CLI path and sudo mode, with the sudo password if it uses it. */
  cli: DockerCli;
  isWindows: boolean;
  lastActive: number;
  activeOperations: number;
  cancelIdle?: () => void;
}

/** A connect still waiting on a person (TOTP, a browser sign-in). */
interface PendingEntry {
  userId: string;
  hostId: number;
  expiresAt: number;
  /** Gives up: answers the open prompt with nothing. */
  cancel: () => void;
}

export interface DockerSessions {
  add: (session: DockerSession) => void;
  /** The session when `userId` owns it. */
  get: (id: string, userId: string) => DockerSession | undefined;
  /** This user's open session on a host, if they have one. */
  forHost: (userId: string, hostId: number) => DockerSession | undefined;
  close: (id: string) => void;
  /** Who holds this id, open or still connecting. */
  ownerOf: (id: string) => string | undefined;
  touch: (session: DockerSession) => void;
  /** Runs `fn` with the session marked busy, so idle cleanup waits. */
  run: <T>(session: DockerSession, fn: () => Promise<T>) => Promise<T>;
  exec: (session: DockerSession, command: string) => Promise<string>;
  setPending: (id: string, entry: PendingEntry) => void;
  getPending: (id: string) => PendingEntry | undefined;
  clearPending: (id: string) => void;
  closeAll: () => void;
}

/**
 * Runs one command and resolves stdout, rejecting on a non-zero exit. With a
 * CLI in sudo password mode the password goes in as the first stdin line.
 */
export async function execOnClient(
  client: Client,
  command: string,
  cli?: DockerCli,
): Promise<string> {
  const run = prepareExec(cli, command);
  const result = await collectExec(
    (cmd, callback) =>
      client.exec(cmd, (err, stream) => callback(err ?? undefined, stream)),
    run.command,
    {
      maxStdoutBytes: MAX_OUTPUT_BYTES,
      ...(run.stdin ? { stdin: run.stdin } : {}),
    },
  );
  if (result.code !== 0) {
    throw new Error(result.stderr || `Command exited with code ${result.code}`);
  }
  return result.stdout.toString();
}

export function createDockerSessions(
  schedule: PluginSchedule,
  log: FeatureLogger,
): DockerSessions {
  const sessions = new Map<string, DockerSession>();
  const pending = new Map<string, PendingEntry>();
  countSessions("docker", () => sessions.size);

  const end = (session: DockerSession) => {
    session.cancelIdle?.();
    sessions.delete(session.id);
    session.dispose();
  };

  const scheduleIdle = (session: DockerSession) => {
    session.cancelIdle?.();
    session.cancelIdle = schedule.after(SESSION_IDLE_MS, () => {
      if (sessions.get(session.id) !== session) return;
      if (session.activeOperations > 0) {
        scheduleIdle(session);
        return;
      }
      end(session);
    });
  };

  schedule.every(
    PENDING_SWEEP_MS,
    () => {
      const now = Date.now();
      for (const [id, entry] of pending) {
        if (now < entry.expiresAt) continue;
        pending.delete(id);
        entry.cancel();
      }
    },
    { id: "pending-sweep" },
  );

  return {
    add: (session) => {
      const existing = sessions.get(session.id);
      if (existing) end(existing);
      sessions.set(session.id, session);
      session.client.once("close", () => {
        if (sessions.get(session.id) === session) {
          session.cancelIdle?.();
          sessions.delete(session.id);
        }
      });
      scheduleIdle(session);
    },

    get: (id, userId) => {
      const session = sessions.get(id);
      return session && session.userId === userId ? session : undefined;
    },

    forHost: (userId, hostId) => {
      for (const session of sessions.values()) {
        if (session.userId === userId && session.hostId === hostId) {
          return session;
        }
      }
      return undefined;
    },

    ownerOf: (id) => sessions.get(id)?.userId ?? pending.get(id)?.userId,

    close: (id) => {
      const session = sessions.get(id);
      if (session) end(session);
      const entry = pending.get(id);
      if (entry) {
        pending.delete(id);
        entry.cancel();
      }
    },

    touch: (session) => {
      session.lastActive = Date.now();
      scheduleIdle(session);
    },

    run: async (session, fn) => {
      session.lastActive = Date.now();
      session.activeOperations++;
      try {
        return await fn();
      } finally {
        session.activeOperations--;
      }
    },

    exec: async (session, command) => {
      const started = Date.now();
      try {
        return await execOnClient(session.client, command, session.cli);
      } catch (error) {
        log.warn("Docker command failed", {
          hostId: session.hostId,
          command: command.match(/(?:\bdocker|\bpodman|') (\S+)/)?.[1],
          durationMs: Date.now() - started,
          error: getErrorMessage(error),
        });
        throw error;
      }
    },

    setPending: (id, entry) => {
      const existing = pending.get(id);
      if (existing) existing.cancel();
      pending.set(id, entry);
    },

    getPending: (id) => pending.get(id),

    clearPending: (id) => {
      pending.delete(id);
    },

    closeAll: () => {
      for (const session of [...sessions.values()]) end(session);
      for (const entry of pending.values()) entry.cancel();
      pending.clear();
    },
  };
}
