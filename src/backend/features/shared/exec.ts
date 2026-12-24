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
}

export interface ExecOptions {
  /** Written to stdin right after the channel opens. */
  stdin?: string;
  /** Stops reading and closes the channel once stdout grows past this. */
  maxStdoutBytes?: number;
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
  const { stdin, maxStdoutBytes } = options;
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

      const finish = (
        code: number,
        extra: { exceededLimit?: boolean } = {},
      ) => {
        if (settled) return;
        settled = true;
        resolve({
          stdout: Buffer.concat(stdoutChunks),
          stderr,
          code,
          ...extra,
        });
      };

      stream.on("data", (chunk: Buffer) => {
        if (settled) return;
        stdoutBytes += chunk.length;
        if (maxStdoutBytes !== undefined && stdoutBytes > maxStdoutBytes) {
          stderr = `Command output exceeds ${maxStdoutBytes} bytes`;
          finish(1, { exceededLimit: true });
          stream.close();
          return;
        }
        stdoutChunks.push(chunk);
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
