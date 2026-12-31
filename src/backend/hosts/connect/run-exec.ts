/**
 * Runs one command on an open ssh2 client with a time limit
 * and caps on how much output is kept.
 */

interface RunExecOptions {
  timeoutMs?: number;
  maxOutputBytes?: number;
  /** Written to the command's standard input, then closed. */
  stdin?: string;
}

const EXEC_DEFAULT_TIMEOUT_MS = 30_000;
const EXEC_MAX_TIMEOUT_MS = 10 * 60_000;
const EXEC_DEFAULT_MAX_OUTPUT = 256 * 1024;
const EXEC_HARD_MAX_OUTPUT = 4 * 1024 * 1024;
const EXEC_MAX_COMMAND_LENGTH = 64 * 1024;

interface ExecStream {
  on: (event: string, listener: (...args: never[]) => void) => unknown;
  stderr: { on: (event: string, listener: (chunk: Buffer) => void) => unknown };
  write: (data: string) => unknown;
  end: (data?: string) => unknown;
  close: () => void;
}

export interface ExecClient {
  exec: (
    command: string,
    callback: (error: Error | undefined, stream: ExecStream) => void,
  ) => unknown;
}

interface ExecResult {
  stdout: string;
  stderr: string;
  /** Null when the command was killed by a signal or hit the time limit. */
  code: number | null;
  truncated: boolean;
  timedOut: boolean;
}

/** Output up to a limit. Decoded at the end, a chunk may split a letter. */
function keptOutput(limit: number) {
  const chunks: Buffer[] = [];
  let size = 0;
  return {
    truncated: false,
    add(chunk: Buffer) {
      const kept = chunk.subarray(0, limit - size);
      if (kept.length < chunk.length) this.truncated = true;
      if (kept.length > 0) chunks.push(kept);
      size += kept.length;
    },
    text: () => Buffer.concat(chunks).toString("utf8"),
  };
}

export function runExec(
  client: ExecClient,
  command: string,
  options: RunExecOptions = {},
): Promise<ExecResult> {
  if (typeof command !== "string" || command.trim() === "") {
    return Promise.reject(new Error("A command is required"));
  }
  if (command.length > EXEC_MAX_COMMAND_LENGTH) {
    return Promise.reject(new Error("The command is too long"));
  }
  const timeoutMs = Math.min(
    EXEC_MAX_TIMEOUT_MS,
    Math.max(1000, options.timeoutMs ?? EXEC_DEFAULT_TIMEOUT_MS),
  );
  const maxOutput = Math.min(
    EXEC_HARD_MAX_OUTPUT,
    Math.max(1024, options.maxOutputBytes ?? EXEC_DEFAULT_MAX_OUTPUT),
  );

  return new Promise<ExecResult>((resolve, reject) => {
    let settled = false;
    let timedOut = false;
    let open: ExecStream | null = null;
    const stdout = keptOutput(maxOutput);
    const stderr = keptOutput(maxOutput);

    const finish = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        stdout: stdout.text(),
        stderr: stderr.text(),
        code,
        truncated: stdout.truncated || stderr.truncated,
        timedOut,
      });
    };
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    };
    const closeStream = (stream: ExecStream | null) => {
      try {
        stream?.close();
      } catch {
        // already closed
      }
    };
    // It also covers a server that never answers the request to run it.
    const timer = setTimeout(() => {
      timedOut = true;
      closeStream(open);
      finish(null);
    }, timeoutMs);

    const started = (error: Error | undefined, stream: ExecStream) => {
      if (error) return fail(error);
      if (settled) return closeStream(stream);
      open = stream;
      stream.on("data", ((chunk: Buffer) => stdout.add(chunk)) as never);
      stream.stderr.on("data", (chunk: Buffer) => stderr.add(chunk));
      stream.on("close", ((code: number | null | undefined) => {
        finish(typeof code === "number" ? code : null);
      }) as never);
      stream.on("error", fail as never);
      if (options.stdin !== undefined) stream.end(options.stdin);
    };
    try {
      client.exec(command, started);
    } catch (error) {
      fail(error as Error);
    }
  });
}
