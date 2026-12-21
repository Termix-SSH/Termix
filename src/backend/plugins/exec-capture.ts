/**
 * Test only. When TERMIX_LAB_EXEC_CAPTURE names a file, every remote command
 * a plugin runs is appended to it as one JSON line, so the test lab can replay
 * the commands on other shells and hosts. Does nothing when the variable is
 * not set.
 */
import fs from "node:fs";

interface CapturedExec {
  plugin: string;
  hostId: number | null;
  host?: string | null;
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

const PATCHED = Symbol.for("termix.execCapture");
const FEATURE_IN_STACK = /[\\/]features[\\/]([a-z0-9-]+)[\\/]/;

/** The built-in feature that called, read from a stack trace. */
export function featureFromStack(stack: string | undefined): string | null {
  return FEATURE_IN_STACK.exec(stack ?? "")?.[1] ?? null;
}

type ExecFn = (command: string, ...rest: unknown[]) => unknown;
interface ExecTarget {
  exec: ExecFn;
  config?: { host?: string; port?: number };
  [PATCHED]?: boolean;
}
interface ExecStream {
  on(event: string, fn: (...args: unknown[]) => void): unknown;
  stderr?: { on(event: "data", fn: (d: Buffer) => void): unknown };
}

/**
 * Test only. Built-in features call ssh2 directly, so their commands never
 * pass recordExec. This wraps Client.prototype.exec and records calls whose
 * stack shows a built-in feature. Plugin calls are recorded where they are.
 */
export function captureAllExecs(proto: object): boolean {
  const target = proto as ExecTarget;
  if (!execCaptureFile() || target[PATCHED]) return false;
  const original = target.exec;
  target.exec = function (
    this: ExecTarget,
    command: string,
    ...rest: unknown[]
  ) {
    const feature = featureFromStack(new Error().stack);
    const done = rest[rest.length - 1];
    if (!feature || typeof done !== "function")
      return original.call(this, command, ...rest);
    const started = Date.now();
    const host = this.config?.host
      ? `${this.config.host}:${this.config.port ?? 22}`
      : null;
    const base = {
      plugin: feature,
      hostId: null,
      host,
      command,
      via: "exec" as const,
    };
    rest[rest.length - 1] = (err: Error | undefined, stream: ExecStream) => {
      if (err || !stream) {
        recordExec({
          ...base,
          code: null,
          stderr: err?.message ?? "",
          ms: Date.now() - started,
        });
        return done(err, stream);
      }
      let stderr = "";
      let code: number | null = null;
      let signal: string | null = null;
      stream.stderr?.on("data", (d: Buffer) => {
        if (stderr.length < CAPTURE_STDERR_BYTES) stderr += d.toString("utf8");
      });
      stream.on("exit", (c: unknown, s: unknown) => {
        code = typeof c === "number" ? c : null;
        signal = typeof s === "string" ? s : null;
      });
      stream.on("close", () =>
        recordExec({ ...base, code, signal, stderr, ms: Date.now() - started }),
      );
      return done(err, stream);
    };
    return original.call(this, command, ...rest);
  };
  target[PATCHED] = true;
  return true;
}
