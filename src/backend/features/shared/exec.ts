import type { ClientChannel } from "ssh2";

// One remote command run to the end, with its output collected. Built-in
// features each had their own copy of this loop.

const MAX_STDERR = 1024 * 1024;

export type OpenExec = (
  command: string,
  callback: (err: Error | undefined, stream: ClientChannel) => void,
) => void;

export interface ExecResult {
  stdout: Buffer;
  stderr: string;
  code: number;
  exceededLimit?: boolean;
  /** `keepNewest` left out the start of stdout. */
  dropped?: boolean;
}

export interface ExecOptions {
  /** Written to stdin right after the channel opens. */
  stdin?: string;
  /** Stops reading and closes the channel once stdout grows past this. */
  maxStdoutBytes?: number;
  /** Past the limit, keep the end of stdout instead of failing. */
  keepNewest?: boolean;
}

/** The last `max` bytes, from the start of a line. */
function newest(data: Buffer, max: number): Buffer {
  const end = data.subarray(data.length - max);
  return end.subarray(end.indexOf("\n") + 1);
}

/**
 * Runs `command` and resolves once it ends. Never rejects: a channel that
 * fails to open or errors resolves with code 1 and the reason in stderr.
 */
export function collectExec(
  open: OpenExec,
  command: string,
  options: ExecOptions = {},
): Promise<ExecResult> {
  const { stdin, maxStdoutBytes, keepNewest } = options;
  return new Promise((resolve) => {
    open(command, (err, stream) => {
      if (err) {
        resolve({ stdout: Buffer.alloc(0), stderr: err.message, code: 1 });
        return;
      }

      const stdoutChunks: Buffer[] = [];
      let stdoutBytes = 0;
      let stderr = "";
      let settled = false;
      let dropped = false;

      const collected = () => {
        const all = Buffer.concat(stdoutChunks);
        if (!keepNewest || maxStdoutBytes === undefined) return all;
        if (all.length <= maxStdoutBytes) return all;
        dropped = true;
        return newest(all, maxStdoutBytes);
      };

      const finish = (
        code: number,
        extra: { exceededLimit?: boolean } = {},
      ) => {
        if (settled) return;
        settled = true;
        const stdout = collected();
        resolve({
          stdout,
          stderr,
          code,
          ...(dropped ? { dropped } : {}),
          ...extra,
        });
      };

      stream.on("data", (chunk: Buffer) => {
        if (settled) return;
        stdoutBytes += chunk.length;
        if (
          !keepNewest &&
          maxStdoutBytes !== undefined &&
          stdoutBytes > maxStdoutBytes
        ) {
          stderr = `Command output exceeds ${maxStdoutBytes} bytes`;
          finish(1, { exceededLimit: true });
          stream.close();
          return;
        }
        stdoutChunks.push(chunk);
        // Chunks that fall wholly before the part being kept are let go.
        while (
          keepNewest &&
          maxStdoutBytes !== undefined &&
          stdoutBytes - stdoutChunks[0].length >= maxStdoutBytes
        ) {
          stdoutBytes -= stdoutChunks[0].length;
          stdoutChunks.shift();
          dropped = true;
        }
      });
      stream.stderr.on("data", (chunk: Buffer) => {
        if (stderr.length < MAX_STDERR) stderr += chunk.toString();
      });
      stream.on("close", (code: number | null) => finish(code || 0));
      stream.on("error", (streamErr: Error) => {
        stderr = stderr || streamErr.message;
        finish(1);
      });

      if (stdin !== undefined) stream.write(stdin);
    });
  });
}
