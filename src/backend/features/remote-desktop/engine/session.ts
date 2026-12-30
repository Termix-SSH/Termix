import crypto from "node:crypto";
import { encode, Parser, Status, type Instruction } from "./protocol.js";
import { recordingInstruction, type DesktopRecorder } from "./recording.js";
import { REFRESH_ARGUMENT } from "./worker/remote.js";
import { MEMORY_MESSAGE } from "./worker/memory.js";
import type { ShareVisit } from "../../session-sharing/visits.js";
import type {
  EngineConfig,
  FromWorker,
  LogLevel,
  ToWorker,
} from "./messages.js";

/** The parts of a ws WebSocket a session uses. */
export interface UserSocket {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  /** Bytes the browser has not taken yet. */
  readonly bufferedAmount?: number;
  on(event: "message", listener: (data: unknown) => void): unknown;
  on(event: "close", listener: () => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
  on(event: "pong", listener: () => void): unknown;
  /** A socket level ping. Browsers answer it even in a throttled tab. */
  ping?(): void;
}

/** The parts of a worker_threads Worker a session uses. */
export interface EngineWorker {
  postMessage(message: ToWorker): void;
  on(event: "message", listener: (message: FromWorker) => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
  on(event: "exit", listener: (code: number) => void): unknown;
  terminate(): Promise<number> | void;
}

export interface EngineSessionOptions {
  /** Guacamole connection id; random when not given. */
  id?: string;
  config: EngineConfig;
  worker: EngineWorker;
  recorder?: DesktopRecorder | null;
  log: (
    level: LogLevel,
    message: string,
    meta?: Record<string, unknown>,
  ) => void;
  /** Start with the owner's input off. They can turn it on in the session. */
  viewOnly?: boolean;
  /** Called once, after every user is gone and the worker stopped. */
  onEnd?: (session: EngineSession) => void;
  keepaliveMs?: number;
  inactivityMs?: number;
}

interface User {
  id: string;
  socket: UserSocket;
  owner: boolean;
  readOnly: boolean;
  /** Set for someone who came in through session sharing. */
  visit: ShareVisit | null;
  parser: Parser;
  lastSeen: number;
  /** A viewer too slow for the stream gets nothing until it catches up. */
  behind: boolean;
}

export const SOCKET_OPEN = 1;
const KEY_FRAME_MS = 30_000;
/** The owner's own switch for view only, sent over the tunnel as "1" or "0". */
const VIEW_ONLY_OPCODE = "termix-view-only";
/** What a read-only viewer may still send: frame acks and goodbyes. */
const READ_ONLY_OPCODES = new Set(["sync", "nop", "ack", "disconnect", ""]); // plugin-id-ok: Guacamole sync opcode, not the Sync plugin
/**
 * What a viewer who may control adds to that. The clipboard, files, drives
 * and the screen size stay with the owner.
 */
const CONTROL_OPCODES = new Set(["mouse", "key", "touch"]);
/** A viewer this far behind skips ahead, so it never piles up in memory. */
const VIEWER_BEHIND_BYTES = 4 * 1024 * 1024;
const VIEWER_CAUGHT_UP_BYTES = 256 * 1024;
/** About two seconds of sound, which a slow connection leaves out. */
const SKIP_BYTES = 512 * 1024;
/** The picture and files wait for the owner, so only a bad server gets here. */
const OWNER_LOST_BYTES = 128 * 1024 * 1024;
const OWNER_LOST = "Your connection is too slow for what this session sends";
const VIEWER_ENDED = "The shared session has ended";

function messageText(raw: unknown): string {
  if (typeof raw === "string") return raw;
  if (Buffer.isBuffer(raw)) return raw.toString("utf8");
  if (Array.isArray(raw))
    return Buffer.concat(raw as Buffer[]).toString("utf8");
  return Buffer.from(raw as ArrayBuffer).toString("utf8");
}

/**
 * One built-in engine connection: the worker that speaks RDP, VNC or Telnet,
 * and every browser watching it. The id is what Guacamole calls the
 * connection id, which join tokens name.
 */
export class EngineSession {
  readonly id: string;
  private readonly users = new Map<string, User>();
  private onSnapshot: ((data: string | null) => void) | null = null;
  private keyFrames: NodeJS.Timeout | undefined;
  private readonly keepalive: NodeJS.Timeout;
  private ended = false;
  private ready = false;
  private ownerId: string | null = null;
  /** The owner only watches: their input is dropped here, like a viewer's. */
  private ownerViewOnly = false;

  constructor(private readonly options: EngineSessionOptions) {
    this.id = options.id ?? `$${crypto.randomUUID()}`;
    const { worker } = options;
    worker.on("message", (message) => this.fromWorker(message));
    worker.on("error", (error) => {
      options.log("error", "Remote desktop engine worker crashed", {
        error: error.message,
      });
      const outOfMemory =
        (error as { code?: string }).code === "ERR_WORKER_OUT_OF_MEMORY";
      this.fail(
        outOfMemory ? MEMORY_MESSAGE : "The remote desktop engine stopped",
        Status.SERVER_ERROR,
      );
    });
    worker.on("exit", () => {
      if (!this.ended)
        this.fail("The remote desktop engine stopped", Status.SERVER_ERROR);
    });
    if (options.recorder?.state.recording) {
      worker.postMessage({ t: "recording", on: true });
    }
    worker.postMessage({ t: "start", config: options.config });
    this.ownerViewOnly = options.viewOnly === true;

    const keepaliveMs = options.keepaliveMs ?? 5000;
    // A hidden browser tab or a phone app in the background sends no nop for
    // a while; the socket ping keeps those alive (issue #104).
    const inactivityMs = options.inactivityMs ?? 30000;
    this.keepalive = setInterval(() => {
      const now = Date.now();
      for (const user of [...this.users.values()]) {
        if (now - user.lastSeen > inactivityMs) {
          this.detach(user.id, "inactive");
          continue;
        }
        this.catchUp(user);
        this.sendTo(user, encode("nop"));
        try {
          user.socket.ping?.();
        } catch {
          // Closing already.
        }
      }
    }, keepaliveMs);
    this.keepalive.unref?.();

    if (options.config.protocol === "rustdesk") {
      // Its video has no key frames of its own, and a player needs them to seek.
      this.keyFrames = setInterval(() => {
        if (options.recorder?.state.recording) {
          options.worker.postMessage({ t: "refresh" });
        }
      }, KEY_FRAME_MS);
      this.keyFrames.unref?.();
    } else if (options.recorder) {
      options.recorder.screen = (done) => this.snapshot(done);
    }
  }

  get isReady(): boolean {
    return this.ready;
  }

  get userCount(): number {
    return this.users.size;
  }

  /** Adds a browser. The first owner starts the session; joiners get a snapshot. */
  attach(
    socket: UserSocket,
    {
      owner,
      readOnly,
      visit = null,
    }: { owner: boolean; readOnly: boolean; visit?: ShareVisit | null },
  ): string {
    const user: User = {
      id: `@${crypto.randomUUID()}`,
      socket,
      owner: owner && !this.ownerId,
      readOnly: readOnly && !owner,
      visit,
      parser: new Parser(),
      lastSeen: Date.now(),
      behind: false,
    };
    if (this.ended) {
      visit?.left();
      socket.close(1011, "Session ended");
      return user.id;
    }
    if (user.owner) this.ownerId = user.id;
    this.users.set(user.id, user);
    this.sendTo(user, encode("", this.id));
    // Also tells the browser this session has the switch at all.
    if (user.owner) {
      this.sendTo(
        user,
        encode(VIEW_ONLY_OPCODE, this.ownerViewOnly ? "1" : "0"),
      );
    }
    if (this.options.recorder) {
      this.sendTo(user, recordingInstruction(this.options.recorder.state));
    }
    socket.on("message", (data) => this.fromUser(user, data));
    socket.on("pong", () => {
      user.lastSeen = Date.now();
    });
    socket.on("close", () => this.detach(user.id, "closed"));
    socket.on("error", () => this.detach(user.id, "error"));
    this.options.worker.postMessage({
      t: "join",
      user: user.id,
      owner: user.owner,
      readOnly: user.readOnly,
    });
    visit?.entered(() => this.detach(user.id, VIEWER_ENDED));
    return user.id;
  }

  get viewOnly(): boolean {
    return this.ownerViewOnly;
  }

  /** Turns the owner's input off or on, and tells their browser. */
  setViewOnly(on: boolean): void {
    this.ownerViewOnly = on;
    const owner = this.ownerId ? this.users.get(this.ownerId) : undefined;
    if (owner) this.sendTo(owner, encode(VIEW_ONLY_OPCODE, on ? "1" : "0"));
    this.options.log("info", on ? "View only on" : "View only off", {
      session: this.id,
    });
  }

  /** Tells every browser whether the session is recorded. */
  showRecording(): void {
    const { recorder } = this.options;
    if (!recorder) return;
    if (!this.ended) {
      this.options.worker.postMessage({
        t: "recording",
        on: recorder.state.recording,
      });
    }
    const data = recordingInstruction(recorder.state);
    for (const user of [...this.users.values()]) this.sendTo(user, data);
  }

  /**
   * Hands over the current screen as instructions, before anything drawn
   * after it. Null when the session ended first.
   */
  snapshot(done: (data: string | null) => void): boolean {
    if (this.ended || this.onSnapshot) return false;
    this.onSnapshot = done;
    try {
      this.options.worker.postMessage({ t: "snapshot" });
    } catch {
      this.onSnapshot = null;
      return false;
    }
    return true;
  }

  /** Ends the session and tells everyone why. */
  refuse(message: string): void {
    this.fail(message, Status.CLIENT_FORBIDDEN);
  }

  /** Ends the connection for everyone. */
  end(reason = "Session ended"): void {
    if (this.ended) return;
    this.ended = true;
    clearInterval(this.keepalive);
    clearInterval(this.keyFrames);
    try {
      this.options.worker.postMessage({ t: "stop" });
    } catch {
      // The worker may be gone already.
    }
    const worker = this.options.worker;
    setTimeout(() => void worker.terminate(), 1000).unref?.();
    for (const user of [...this.users.values()]) {
      this.users.delete(user.id);
      this.closeSocket(user, 1000, user.owner ? reason : VIEWER_ENDED);
      user.visit?.left();
    }
    this.onSnapshot?.(null);
    this.onSnapshot = null;
    this.options.onEnd?.(this);
  }

  private fail(message: string, status: number): void {
    if (this.ended) return;
    for (const user of this.users.values()) {
      this.sendTo(
        user,
        user.owner
          ? encode("error", message, status)
          : encode("error", VIEWER_ENDED, Status.SESSION_CLOSED),
      );
    }
    this.end(message);
  }

  private detach(userId: string, why: string): void {
    const user = this.users.get(userId);
    if (!user) return;
    this.users.delete(userId);
    this.closeSocket(user, 1000, why);
    user.visit?.left();
    if (this.ended) return;
    if (user.owner) {
      this.end("The owner left");
      return;
    }
    this.options.worker.postMessage({ t: "leave", user: userId });
  }

  private closeSocket(user: User, code: number, reason: string): void {
    try {
      if (user.socket.readyState === SOCKET_OPEN)
        user.socket.close(code, reason);
    } catch {
      // Already closing.
    }
  }

  private sendTo(user: User, data: string): void {
    if (user.socket.readyState !== SOCKET_OPEN) return;
    try {
      user.socket.send(data);
    } catch {
      this.detach(user.id, "send failed");
    }
  }

  /** Session output. A viewer who can't keep up misses some of it. */
  private stream(user: User, data: string, skippable = false): void {
    const waiting = user.socket.bufferedAmount ?? 0;
    if (user.owner) {
      if (waiting > OWNER_LOST_BYTES) {
        this.fail(OWNER_LOST, Status.SERVER_ERROR);
        return;
      }
    } else if (waiting > VIEWER_BEHIND_BYTES) {
      user.behind = true;
    }
    if (user.behind || (skippable && waiting > SKIP_BYTES)) return;
    this.sendTo(user, data);
  }

  /** Joining again sends the whole screen as it is now. */
  private catchUp(user: User): void {
    if (
      !user.behind ||
      (user.socket.bufferedAmount ?? 0) > VIEWER_CAUGHT_UP_BYTES
    ) {
      return;
    }
    user.behind = false;
    this.options.worker.postMessage({
      t: "join",
      user: user.id,
      owner: false,
      readOnly: user.readOnly,
    });
  }

  private fromUser(user: User, raw: unknown): void {
    // A browser that was cut off can still send until its socket closes.
    if (this.ended || !this.users.has(user.id)) return;
    user.lastSeen = Date.now();
    let instructions: Instruction[];
    try {
      instructions = user.parser.receive(messageText(raw));
    } catch {
      this.sendTo(
        user,
        encode("error", "Bad request", Status.CLIENT_BAD_REQUEST),
      );
      this.detach(user.id, "bad request");
      return;
    }
    for (const { opcode, args } of instructions) {
      if (opcode === "disconnect") {
        this.detach(user.id, "disconnect");
        return;
      }
      if (this.answered(user, opcode, args) || !this.allows(user, opcode)) {
        continue;
      }
      if (!user.readOnly) this.options.recorder?.input(opcode, args);
      this.options.worker.postMessage({
        t: "input",
        user: user.id,
        opcode,
        args,
      });
    }
  }

  /** What the session settles itself, without the worker. */
  private answered(user: User, opcode: string, args: string[]): boolean {
    switch (opcode) {
      case "":
        // The tunnel's own ping, answered by the server like Guacamole's proxy does.
        if (args[0] === "ping")
          this.sendTo(user, encode("", "ping", args[1] ?? ""));
        return true;
      case "nop":
        return true;
      case VIEW_ONLY_OPCODE:
        if (user.owner) this.setViewOnly(args[0] === "1");
        return true;
      case "argv":
        // Video can't start without a whole picture, so anyone may ask.
        if (user.owner || args[2] !== REFRESH_ARGUMENT) return false;
        this.options.worker.postMessage({ t: "refresh" });
        return true;
      default:
        return false;
    }
  }

  private allows(user: User, opcode: string): boolean {
    if (READ_ONLY_OPCODES.has(opcode)) return true;
    if (user.owner) return !this.ownerViewOnly || opcode === "size";
    return !user.readOnly && CONTROL_OPCODES.has(opcode);
  }

  private fromWorker(message: FromWorker): void {
    switch (message.t) {
      case "out": {
        if (message.to) {
          const user = this.users.get(message.to);
          if (user) this.stream(user, message.data);
          return;
        }
        if (!message.except) this.options.recorder?.output(message.data);
        for (const user of this.users.values()) {
          if (user.id === message.except) continue;
          this.stream(user, message.data, message.skippable);
        }
        return;
      }
      case "ready":
        this.ready = true;
        return;
      case "snapshot": {
        const done = this.onSnapshot;
        this.onSnapshot = null;
        done?.(message.data);
        return;
      }
      case "error":
        this.fail(message.message, message.status);
        return;
      case "closed":
        for (const user of this.users.values()) {
          this.sendTo(user, encode("disconnect"));
        }
        this.end("The remote side closed the connection");
        return;
      case "log":
        this.options.log(message.level, message.message, message.meta);
        return;
    }
  }
}
