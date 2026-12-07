/**
 * Test only. When TERMIX_LAB_EXEC_CAPTURE names a file, every remote command
 * a plugin runs is appended to it as one JSON line, so the test lab can replay
 * the commands on other shells and hosts. Does nothing when the variable is
 * not set.
 */
import fs from "node:fs";

export interface CapturedExec {
  plugin: string;
  hostId: number | null;
  command: string;
  code: number | null;
  signal?: string | null;
  stderr: string;
  ms: number;
  via: "exec" | "channel";
}

const MAX_COMMAND = 64 * 1024;
export const CAPTURE_STDERR_BYTES = 4096;

export function execCaptureFile(): string | null {
  const file = process.env.TERMIX_LAB_EXEC_CAPTURE?.trim();
  return file ? file : null;
}

export function hostIdOf(host: unknown): number | null {
  if (typeof host === "number" && Number.isInteger(host)) return host;
  const id = (host as { id?: unknown } | null)?.id;
  return typeof id === "number" && Number.isInteger(id) ? id : null;
}

export function recordExec(entry: CapturedExec): void {
  const file = execCaptureFile();
  if (!file) return;
  const line = JSON.stringify({
    at: new Date().toISOString(),
    ...entry,
    command: entry.command.slice(0, MAX_COMMAND),
    stderr: entry.stderr.slice(0, CAPTURE_STDERR_BYTES),
  });
  try {
    fs.appendFileSync(file, line + "\n", { mode: 0o600 });
  } catch {
    // a test aid must never break a command
  }
}
