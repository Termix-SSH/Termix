import { cleanProgramMessage } from "../../../../../types/ssh-terminal/program-message";

/**
 * Reads what a shell or program says about itself in OSC sequences. All of it
 * comes from the server, so everything here is checked, cut to a length and
 * turned into plain values.
 */

const MAX_INPUT = 4096;
const MAX_PATH = 1024;

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
export type PromptMark =
  | { kind: "prompt" }
  | { kind: "input" }
  | { kind: "output" }
  | { kind: "end"; exit: number | null };

/** OSC 133, and the same letters in VS Code's OSC 633. */
export function readPromptMark(data: string): PromptMark | null {
  const [letter, value] = data.slice(0, MAX_INPUT).split(";", 2);
  switch (letter) {
    case "A":
      return { kind: "prompt" };
    case "B":
      return { kind: "input" };
    case "C":
      return { kind: "output" };
    case "D":
      return {
        kind: "end",
        exit: value && /^-?\d{1,10}$/.test(value) ? Number(value) : null,
      };
    default:
      return null;
  }
}

export interface ShellFolder {
  path: string;
  /** The machine it is on. Empty when the shell did not say. */
  host: string;
}

/** An absolute path the way Files and the terminal take it, or null. */
function readPath(value: string): string | null {
  if (!value || value.length > MAX_PATH || CONTROL.test(value)) return null;
  const windows = /^\/?([A-Za-z]:)(?:[\\/](.*))?$/.exec(value);
  if (windows) {
    return `/${windows[1]}/${(windows[2] ?? "").replace(/\\/g, "/")}`;
  }
  // "//server/share" would reach out to another machine on Windows.
  return /^\/(?!\/)/.test(value) ? value : null;
}

/** OSC 7: file://host/path, percent encoded or not. */
export function readFolderUrl(data: string): ShellFolder | null {
  if (data.length > MAX_INPUT) return null;
  const found = /^file:\/\/([A-Za-z0-9._-]{0,253})(\/.*)$/s.exec(data);
  if (!found) return null;
  let decoded = found[2];
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // Sent as is, with a percent sign in the name.
  }
  const path = readPath(decoded);
  return path ? { path, host: found[1].toLowerCase() } : null;
}

/** OSC 9;9 from Windows shells, and VS Code's P;Cwd=. No host in either. */
export function readPlainFolder(value: string): ShellFolder | null {
  const path = readPath(value.replace(/^"(.*)"$/s, "$1"));
  return path ? { path, host: "" } : null;
}

/**
 * OSC 9 as iTerm uses it. A number first means one of ConEmu's commands, like
 * 9;4 for progress, and those are no message.
 */
export function readOsc9(
  data: string,
): { folder: ShellFolder | null } | { message: string } | null {
  if (data.startsWith("9;")) return { folder: readPlainFolder(data.slice(2)) };
  if (/^\d{1,2}(?:;|$)/.test(data)) return null;
  const message = cleanProgramMessage(data);
  return message ? { message } : null;
}

function joinParts(title: string, body: string): string | null {
  const parts = [cleanProgramMessage(title), cleanProgramMessage(body)].filter(
    Boolean,
  );
  return parts.length ? cleanProgramMessage(parts.join(": ")) : null;
}

/** OSC 777;notify;title;body, from urxvt and foot. */
export function readOsc777(data: string): string | null {
  const [kind, title = "", ...body] = data.slice(0, MAX_INPUT).split(";");
  return kind === "notify" ? joinParts(title, body.join(";")) : null;
}

/**
 * OSC 99 from kitty, in its simple form: one piece with a title or a body.
 * Pieces that continue, icons, buttons and questions are left out.
 */
export function readOsc99(data: string): string | null {
  const cut = data.slice(0, MAX_INPUT);
  const split = cut.indexOf(";");
  if (split < 0) return null;
  const meta = new Map(
    cut
      .slice(0, split)
      .split(":")
      .map((part) => {
        const at = part.indexOf("=");
        return [part.slice(0, at), part.slice(at + 1)] as const;
      }),
  );
  if (meta.get("d") === "0") return null;
  if (!["title", "body"].includes(meta.get("p") ?? "title")) return null;
  let text = cut.slice(split + 1);
  if (meta.get("e") === "1") {
    try {
      const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
      text = new TextDecoder().decode(bytes);
    } catch {
      return null;
    }
  }
  return cleanProgramMessage(text) || null;
}
