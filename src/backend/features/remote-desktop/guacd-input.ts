import type { EventEmitter } from "node:events";
import type { ShareVisit } from "../session-sharing/visits.js";
import {
  DISPLAY_MAX_PAYLOAD,
  Parser,
  Status,
  encode,
} from "./engine/protocol.js";

/** What a browser may send guacd once the session is up. */
const CLIENT_OPCODES = new Set([
  "",
  "ack",
  "argv",
  "audio",
  "blob",
  "clipboard",
  "disconnect",
  "end",
  "file",
  "get",
  "key",
  "mouse",
  "nop",
  "pipe",
  "put",
  "size",
  "sync",
  "touch",
]);

/** A read-only viewer only keeps the stream going. Same list as the engine. */
const READ_ONLY_OPCODES = new Set(["", "ack", "disconnect", "nop", "sync"]);

/** What a viewer who may control adds to that. */
const CONTROL_OPCODES = new Set([
  ...READ_ONLY_OPCODES,
  "key",
  "mouse",
  "touch",
]);

/**
 * What a viewer gets back: drawing, sound and the state of the tunnel. The
 * clipboard, files, drives and everything that names the machine stay out.
 */
const VIEWER_OUTPUT = new Set([
  "",
  "ack",
  "arc",
  "audio",
  "cfill",
  "clip",
  "close",
  "copy",
  "cstroke",
  "cursor",
  "curve",
  "disconnect",
  "dispose",
  "distort",
  "identity",
  "img",
  "lfill",
  "line",
  "lstroke",
  "mouse",
  "move",
  "nop",
  "pop",
  "push",
  "ready",
  "rect",
  "reset",
  "set",
  "shade",
  "size",
  "start",
  "sync",
  "transfer",
  "transform",
  "video",
]);
const STREAM_OPCODES = new Set(["audio", "img", "video"]);
/** They reuse stream numbers, so what follows is no longer a picture. */
const OTHER_STREAM_OPCODES = new Set(["argv", "clipboard", "file", "pipe"]);
const VIEWER_MAX_UNSENT_BYTES = 16 * 1024 * 1024;
const VIEWER_ENDED = "The shared session has ended";

export type GuacdViewer = { readOnly: boolean; visit: ShareVisit | null };

type ClientSocket = EventEmitter & {
  readonly readyState: number;
  readonly OPEN: number;
  readonly bufferedAmount: number;
  close(code?: number, reason?: string): void;
  terminate(): void;
  send(data: unknown, ...rest: unknown[]): void;
};

function messageText(data: unknown): string {
  if (typeof data === "string") return data;
  if (Array.isArray(data)) return Buffer.concat(data as Buffer[]).toString();
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString();
  return Buffer.isBuffer(data) ? data.toString() : "";
}

/**
 * Turns one browser message into what guacd gets: only known instructions,
 * input dropped for read-only viewers, each one written out again so guacd
 * never sees text the check did not read. Null means the message was bad.
 */
export function filterGuacdInput(
  parser: Parser,
  text: string,
  viewer: Pick<GuacdViewer, "readOnly"> | null,
): string | null {
  let instructions;
  try {
    instructions = parser.receive(text);
  } catch {
    return null;
  }
  const allowed = !viewer
    ? CLIENT_OPCODES
    : viewer.readOnly
      ? READ_ONLY_OPCODES
      : CONTROL_OPCODES;
  let out = "";
  for (const { opcode, args } of instructions) {
    if (allowed.has(opcode)) out += encode(opcode, ...args);
  }
  return out;
}

/** Cuts what guacd sends down to what a viewer may see. */
export function createViewerOutput(): (text: string) => string {
  const parser = new Parser();
  const streams = new Set<string>();
  return (text) => {
    let out = "";
    for (const { opcode, args } of parser.receive(text)) {
      if (opcode === "blob" || opcode === "end") {
        if (!streams.has(args[0])) continue;
        if (opcode === "end") streams.delete(args[0]);
      } else if (opcode === "error") {
        out += encode("error", VIEWER_ENDED, Status.SESSION_CLOSED);
        continue;
      } else {
        if (STREAM_OPCODES.has(opcode)) streams.add(args[0]);
        else if (OTHER_STREAM_OPCODES.has(opcode)) streams.delete(args[0]);
        else if (opcode === "body") streams.delete(args[1]);
        if (!VIEWER_OUTPUT.has(opcode)) continue;
      }
      out += encode(opcode, ...args);
    }
    return out;
  };
}

/**
 * Puts the filters around guacamole-lite's socket. Must run before the socket
 * is handed to guacamole-lite. Null viewer means the owner.
 */
export function guardGuacdSocket(
  ws: ClientSocket,
  viewer: GuacdViewer | null,
): void {
  const parser = new Parser(DISPLAY_MAX_PAYLOAD);
  // ws closes the socket itself after a bad or oversized frame.
  ws.on("error", () => {});
  const emit = ws.emit.bind(ws);
  ws.emit = ((event: string | symbol, ...args: unknown[]) => {
    // guacamole-lite takes every close listener off, so this can't be one.
    if (event === "close") viewer?.visit?.left();
    if (event !== "message") return emit(event, ...args);
    // A viewer who was cut off can still send until the socket closes.
    if (viewer && ws.readyState !== ws.OPEN) return true;
    const out = filterGuacdInput(parser, messageText(args[0]), viewer);
    if (out === null) {
      ws.close(1008, "Bad request");
      return true;
    }
    if (out) emit("message", out, false);
    return true;
  }) as typeof ws.emit;
  if (!viewer) return;

  const send = ws.send.bind(ws);
  const filter = createViewerOutput();
  ws.send = (data, ...rest) => {
    if (ws.bufferedAmount > VIEWER_MAX_UNSENT_BYTES) {
      ws.terminate();
      return;
    }
    let out: string;
    try {
      out = filter(messageText(data));
    } catch {
      ws.terminate();
      return;
    }
    if (out) send(out, ...rest);
  };
  viewer.visit?.entered(() => ws.close(1000, VIEWER_ENDED));
}
