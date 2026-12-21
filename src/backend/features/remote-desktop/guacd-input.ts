import type { EventEmitter } from "node:events";
import { DISPLAY_MAX_PAYLOAD, Parser, encode } from "./engine/protocol.js";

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

type ClientSocket = EventEmitter & {
  close(code?: number, reason?: string): void;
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
  readOnly: boolean,
): string | null {
  let instructions;
  try {
    instructions = parser.receive(text);
  } catch {
    return null;
  }
  const allowed = readOnly ? READ_ONLY_OPCODES : CLIENT_OPCODES;
  let out = "";
  for (const { opcode, args } of instructions) {
    if (allowed.has(opcode)) out += encode(opcode, ...args);
  }
  return out;
}

/**
 * Puts the filter in front of guacamole-lite's message listener. Must run
 * before the socket is handed to guacamole-lite.
 */
export function guardGuacdSocket(ws: ClientSocket, readOnly: boolean): void {
  const parser = new Parser(DISPLAY_MAX_PAYLOAD);
  // ws closes the socket itself after a bad or oversized frame.
  ws.on("error", () => {});
  const emit = ws.emit.bind(ws);
  ws.emit = ((event: string | symbol, ...args: unknown[]) => {
    if (event !== "message") return emit(event, ...args);
    const out = filterGuacdInput(parser, messageText(args[0]), readOnly);
    if (out === null) {
      ws.close(1008, "Bad request");
      return true;
    }
    if (out) emit("message", out, false);
    return true;
  }) as typeof ws.emit;
}
