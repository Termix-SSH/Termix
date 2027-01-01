import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer } from "ws";
import { isEngineProtocol, mergeSettings } from "./defaults.js";
import { DISPLAY_MAX_PAYLOAD, encode, Status } from "./protocol.js";
import type { EngineConfig, EngineProtocol } from "./messages.js";
import { DesktopRecorder } from "./recording.js";
import {
  isElectronIpcAvailable,
  requestFromElectronMain,
} from "../../../utils/electron-ipc-bridge.js";
import { hasAnonymousTls, TLS_NODE_SETTING } from "./worker/node-tls.js";
import { REQUIRED_MESSAGE } from "../../session-recording/policy.js";
import {
  EngineSession,
  SOCKET_OPEN,
  type EngineSessionOptions,
  type EngineWorker,
  type UserSocket,
} from "./session.js";
import {
  VIEW_ONLY_SETTING,
  type GuacamoleToken,
  type TermixGuacMeta,
} from "../token-service.js";
import type { ShareVisit } from "../../session-sharing/visits.js";
import type { RemoteSessions } from "../sessions.js";
import { getErrorMessage } from "../../../utils/error-message.js";
import { type FeatureLogger } from "../../shared/logger.js";

let driveRoot: string | undefined;

/** Where drive folders live when RDP_DRIVE_PATH is not set. */
export function setDriveRoot(dir: string | undefined): void {
  driveRoot = dir;
}

/** The RDP drive folder for a user in built-in mode. */
export function rdpDrivePath(
  userId: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const root =
    env.RDP_DRIVE_PATH?.trim() ||
    driveRoot ||
    path.join(env.DATA_DIR || "./db/data", "rdp-drive");
  return path.resolve(root, userId.replace(/[^A-Za-z0-9_-]/g, "_"));
}

/**
 * A saved host's session id is known when its token is minted, so its page
 * can name the session before the display connects.
 */
export function builtinSessionId(termixConnectId: string): string {
  return `$${termixConnectId}`;
}

let compiled: Promise<WebAssembly.Module> | null = null;

/** The engine module, compiled once and shared with every worker. */
function engineModule(): Promise<WebAssembly.Module> {
  compiled ??= fs.promises
    .readFile(fileURLToPath(new URL("./wasm/engine_bg.wasm", import.meta.url)))
    .then((bytes) => WebAssembly.compile(bytes))
    .catch((error) => {
      // The next session tries again.
      compiled = null;
      throw error;
    });
  return compiled;
}

/** A hostile server can only grow one session's heap this far. */
export const WORKER_LIMITS = { maxOldGenerationSizeMb: 512 } as const;

/** The heap limit is only one part: worker/memory.ts watches the total. */
export function spawnWorker(
  wasm: WebAssembly.Module,
  memoryLimit?: number,
): EngineWorker {
  return new Worker(new URL("./worker.js", import.meta.url), {
    workerData: { wasm, memoryLimit },
    resourceLimits: WORKER_LIMITS,
  }) as unknown as EngineWorker;
}

/** The app's own OpenSSL Node, when this process runs on BoringSSL. */
async function tlsNode(): Promise<string> {
  if (hasAnonymousTls() || !isElectronIpcAvailable()) return "";
  return requestFromElectronMain<string | null>("bundled-node", {}).then(
    (node) => node ?? "",
    () => "",
  );
}

interface BuiltinEngineDeps {
  log: FeatureLogger;
  sessions: RemoteSessions;
  /** Called when a primary session opens; returns what to release on close. */
  onOpen?: (meta: TermixGuacMeta, sessionId: string) => Array<() => void>;
  spawn?: (wasm: WebAssembly.Module) => EngineWorker;
  module?: () => Promise<WebAssembly.Module>;
}

/**
 * The remote desktop engine. Every connection is an EngineSession with its
 * own worker, and browsers speak the Guacamole protocol to it.
 */
type RecordingControl =
  | { ok: true; recording: boolean; required: boolean }
  | { ok: false; status: number; error: string };

interface LiveSession {
  session: EngineSession;
  userId: string;
  recorder: DesktopRecorder;
}

export class BuiltinEngine {
  private readonly live = new Map<string, LiveSession>();
  private readonly wss = new WebSocketServer({
    noServer: true,
    maxPayload: DISPLAY_MAX_PAYLOAD,
  });

  private closing = false;

  constructor(private readonly deps: BuiltinEngineDeps) {}

  has(sessionId: string): boolean {
    return this.live.has(sessionId);
  }

  handleUpgrade(
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    token: GuacamoleToken,
    visit: ShareVisit | null = null,
  ): void {
    this.wss.handleUpgrade(request, socket, head, (ws) => {
      // ws closes the socket itself after a bad or oversized frame.
      ws.on("error", () => {});
      const query = new URL(request.url ?? "/", "http://localhost")
        .searchParams;
      this.open(token, query, ws as unknown as UserSocket, visit).catch(
        (error) => {
          this.deps.log.error("Failed to open a remote desktop session", {
            operation: "engine_open_error",
            error: getErrorMessage(error),
          });
          refuse(ws as unknown as UserSocket, "Could not start the session");
        },
      );
    });
  }

  /** Joins a live session, or starts the one a token describes. */
  async open(
    token: GuacamoleToken,
    query: URLSearchParams,
    socket: UserSocket,
    visit: ShareVisit | null = null,
  ): Promise<EngineSession | null> {
    if (token.connection.join) return this.join(token, socket, visit);
    try {
      return await this.start(token, query, socket);
    } finally {
      // What was opened for a session that never started, like its tunnel.
      const id = token.termixMeta?.termixConnectId;
      if (id) this.deps.sessions.abandon(id);
    }
  }

  private join(
    token: GuacamoleToken,
    socket: UserSocket,
    visit: ShareVisit | null,
  ): EngineSession | null {
    const session = this.live.get(token.connection.join ?? "")?.session;
    if (!session) {
      visit?.left();
      refuse(socket, "The session has ended", Status.RESOURCE_NOT_FOUND);
      return null;
    }
    session.attach(socket, {
      owner: false,
      readOnly: visit?.readOnly ?? token.connection.readOnly !== false,
      visit,
    });
    return session;
  }

  private async start(
    token: GuacamoleToken,
    query: URLSearchParams,
    socket: UserSocket,
  ): Promise<EngineSession | null> {
    const protocol = token.connection.type;
    if (!isEngineProtocol(protocol)) {
      refuse(socket, "Unsupported protocol", Status.UNSUPPORTED);
      return null;
    }
    const settings = mergeSettings(protocol, token.connection.settings, query);
    const meta = token.termixMeta;
    const userId = meta?.ownerUserId ?? token.userId;
    const config: EngineConfig = { protocol, settings };
    if (protocol === "rdp" && settings["enable-drive"] === "true" && userId) {
      config.drivePath = rdpDrivePath(userId);
    }
    // Always set here, so nobody else can name the program.
    settings[TLS_NODE_SETTING] = await tlsNode();
    // Every token names who made it, and they own the recording.
    const recorder =
      userId &&
      (await DesktopRecorder.start({
        hostId: meta?.hostId ?? null,
        target: meta?.hostName ?? displayAddress(protocol, settings),
        userId,
        protocol: meta?.protocol ?? token.protocol ?? protocol,
        settings,
      }));
    if (!recorder) {
      refuse(socket, REQUIRED_MESSAGE, Status.CLIENT_FORBIDDEN);
      return null;
    }

    let worker: EngineWorker;
    try {
      const wasm = await (this.deps.module ?? engineModule)();
      if (socket.readyState !== SOCKET_OPEN || this.closing) {
        // The person left while this was getting ready.
        await recorder.end();
        return null;
      }
      worker = (this.deps.spawn ?? spawnWorker)(wasm);
    } catch (error) {
      await recorder.end();
      throw error;
    }
    const viewOnly = token.connection.settings[VIEW_ONLY_SETTING] === "true";
    const session = this.run(
      { config, worker, recorder, viewOnly },
      userId,
      meta,
    );
    session.attach(socket, { owner: true, readOnly: false });
    return session;
  }

  /** Makes the session and lists it, until it ends. */
  private run(
    parts: Pick<EngineSessionOptions, "config" | "worker" | "viewOnly"> & {
      recorder: DesktopRecorder;
    },
    userId: string,
    meta: TermixGuacMeta | undefined,
  ): EngineSession {
    const { log, sessions, onOpen } = this.deps;
    const { recorder } = parts;
    const { protocol } = parts.config;
    const session = new EngineSession({
      ...parts,
      id: meta ? builtinSessionId(meta.termixConnectId) : undefined,
      log: (level, message, logMeta) =>
        (log[level] ?? log.info)(message, { protocol, ...logMeta }),
      onEnd: (ended) => {
        this.live.delete(ended.id);
        if (meta) sessions.closed(meta.termixConnectId);
        recorder.end(this.closing ? "stopped" : undefined).catch((error) =>
          log.error("Failed to save a recording", {
            operation: "engine_recording_end_error",
            error: getErrorMessage(error),
          }),
        );
      },
    });
    recorder.onState = () => session.showRecording();
    recorder.onRefused = (message) => session.refuse(message);
    this.live.set(session.id, { session, userId, recorder });
    if (meta) {
      sessions.opened(meta, session.id, onOpen?.(meta, session.id));
    }
    return session;
  }

  /** Whether a built-in engine session is recording right now. */
  isRecordingSession(sessionId: string): boolean {
    return this.live.get(sessionId)?.recorder.state.recording ?? false;
  }

  /** Whether a session is recording, for the user who opened it. */
  recordingState(sessionId: string, userId: string): RecordingControl {
    const live = this.live.get(sessionId);
    if (!live) {
      return { ok: false, status: 404, error: "Session not found" };
    }
    if (live.userId !== userId) {
      return {
        ok: false,
        status: 403,
        error: "Only the session owner can record",
      };
    }
    const { recording, required } = live.recorder.state;
    return { ok: true, recording, required };
  }

  /** Starts or stops recording a running session. */
  async setRecording(
    sessionId: string,
    userId: string,
    on: boolean,
  ): Promise<RecordingControl> {
    const state = this.recordingState(sessionId, userId);
    if (!state.ok) return state;
    const { recorder, session } = this.live.get(sessionId)!;
    const done = await recorder.setOn(on, (ready) => session.snapshot(ready));
    if (done === "required") {
      return {
        ok: false,
        status: 409,
        error: "Recording is required on this host",
      };
    }
    if (recorder.state.recording !== on) {
      return { ok: false, status: 409, error: "Could not start recording" };
    }
    return { ok: true, recording: on, required: recorder.state.required };
  }

  /** Ends a session and closes everyone watching it. */
  endSession(sessionId: string): boolean {
    const session = this.live.get(sessionId)?.session;
    if (!session) return false;
    session.end();
    return true;
  }

  close(): void {
    this.closing = true;
    for (const { session } of [...this.live.values()]) session.end();
    this.live.clear();
    this.wss.close();
  }
}

/** What a session without a saved host is recorded as. */
function displayAddress(
  protocol: EngineProtocol,
  settings: Record<string, string>,
): string {
  if (protocol === "rustdesk" && settings["rustdesk-id"]) {
    return settings["rustdesk-id"];
  }
  return `${settings.hostname}:${settings.port}`;
}

function refuse(
  socket: UserSocket,
  message: string,
  status: number = Status.SERVER_ERROR,
): void {
  try {
    socket.send(encode("error", message, status));
    socket.close(1000, message);
  } catch {
    // The peer is gone.
  }
}
