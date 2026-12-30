import type { RemoteLogin } from "./types.js";

/** What the server and a file worker say to each other. */

/** Calls with a plain answer. File data has its own messages. */
export type Call =
  | "home"
  | "list"
  | "size"
  | "readRange"
  | "mkdir"
  | "remove"
  | "rename"
  | "ping";

/** File bytes one side may have sent that the other has not used yet. */
export const WINDOW_BYTES = 4 * 1024 * 1024;

export type ToWorker =
  | { t: "open"; protocol: string; login: RemoteLogin; settings: unknown }
  | { t: "call"; id: number; call: Call; args: unknown[] }
  | { t: "download"; id: number; path: string; start: number }
  | { t: "upload"; id: number; path: string; overwrite: boolean }
  /** A piece of the file being uploaded. None means it is complete. */
  | { t: "data"; id: number; data?: Uint8Array }
  /** The browser stopped sending, or no longer wants the file. */
  | { t: "abort"; id: number }
  | { t: "used"; id: number; bytes: number }
  | { t: "close" };

export type FromWorker =
  | { t: "opened" }
  | { t: "done"; id: number; value?: unknown }
  /** stop: our own words, which may be shown. taken: the name is in use. */
  | {
      t: "failed";
      id: number;
      message: string;
      stop: boolean;
      taken: boolean;
    }
  | { t: "data"; id: number; data: Uint8Array }
  | { t: "used"; id: number; bytes: number }
  /** The server went away between calls. */
  | { t: "closed" };
