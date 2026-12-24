import type { Display } from "./display.js";
import type { Output } from "./output.js";
import type { DriveFolder } from "./filesystem.js";
import type { LogLevel } from "../messages.js";
import type { Wasm } from "./wasm.js";
import type { GatewayQuestion } from "./rdp/gateway/certificate.js";
import type {
  ClipboardPeer,
  ClipboardTransfers,
} from "./clipboard-transfers.js";

/** Connection parameters by Guacamole's names, with typed reads. */
export class Settings {
  constructor(private readonly values: Record<string, string>) {}

  get(name: string, fallback = ""): string {
    const value = this.values[name];
    return value === undefined || value === null ? fallback : String(value);
  }

  has(name: string): boolean {
    return this.get(name) !== "";
  }

  bool(name: string, fallback = false): boolean {
    const value = this.get(name).toLowerCase();
    if (value === "") return fallback;
    return value === "true" || value === "1" || value === "yes";
  }

  int(name: string, fallback: number): number {
    const value = Number.parseInt(this.get(name), 10);
    return Number.isFinite(value) ? value : fallback;
  }
}

/** The address Quick Connect checked; dialed instead of the name. */
export const DIAL_ADDRESS_SETTING = "termix-dial-address";

/** "true" when a user typed the RustDesk servers in Quick Connect. */
export const TYPED_SERVERS_SETTING = "termix-typed-servers";

/**
 * Set when the browser of the session's owner decodes H.264: "auto" goes back
 * to plain pictures when it can't keep up, "always" stays.
 */
export const H264_SETTING = "termix-h264";

/** Where to open the connection. TLS and logins still use the host name. */
export function dialHost(s: Settings): string {
  return s.get(DIAL_ADDRESS_SETTING) || s.get("hostname");
}

/** What a protocol client can use from the session it runs in. */
export interface RemoteHost {
  readonly out: Output;
  readonly display: Display;
  readonly wasm: Wasm;
  readonly settings: Settings;
  readonly drive: DriveFolder | null;
  log(level: LogLevel, message: string, meta?: Record<string, unknown>): void;
  /** Connected and drawing. */
  ready(): void;
  /** Ends the session with a Guacamole error. */
  fail(message: string, status: number): void;
  /** The remote side closed normally. */
  closed(): void;
  /** Tells the owner's browser what to confirm before it tries again. */
  ask(question: GatewayQuestion): void;
  /** Text the remote copied, for every user. */
  clipboard(text: string): void;
  /** Pictures and files, for a client that has a `clipboardPeer`. */
  readonly transfers: ClipboardTransfers | null;
  /** A file for the owner to download (RDP Download folder, printing). */
  sendFile(name: string, mimetype: string, bytes: Uint8Array): void;
  /** PCM from the remote, 16-bit little endian. */
  audio(rate: number, channels: number, pcm: Uint8Array): void;
  /** Instructions for the owner's browser alone. */
  toOwner(data: string): void;
  /** The picture is drawn here (again), see `RemoteClient.drawHere`. */
  drawn(): void;
}

/** The argv name a browser that lost video frames asks for a new picture with. */
export const REFRESH_ARGUMENT = "rustdesk-refresh";

export interface RemoteClient {
  start(): void;
  mouse(x: number, y: number, mask: number): void;
  key(keysym: number, pressed: boolean): void;
  /** A dpi of 0 keeps the current one. */
  resize(width: number, height: number, dpi: number): void;
  clipboard(text: string): void;
  /** Set when the protocol carries pictures and files too. */
  readonly clipboardPeer?: ClipboardPeer;
  /** How many monitors the session may have. 1 when it can't have more. */
  readonly maxMonitors?: number;
  /** Extra instructions a user joining a running session needs. */
  joined?(): string;
  /**
   * On while someone besides the owner needs the picture: a viewer or a
   * recording. Off, the owner's browser may draw it by itself.
   */
  drawHere?(on: boolean): void;
  /** False while only the owner's browser has the picture. */
  drawsHere?(): boolean;
  /** The owner's browser answered on a stream this client opened. */
  acked?(index: number, message: string, status: number): void;
  /** A named value a user sent with argv. */
  argument?(name: string, value: string): void;
  stop(): void;
}
