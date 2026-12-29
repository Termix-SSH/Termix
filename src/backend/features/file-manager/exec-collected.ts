import type { Response } from "express";
import type { FeatureContext } from "../types.js";
import { sendRemoteFailure } from "./error-message.js";
import { shellQuote } from "../../../types/shell-quote.js";
import { execChannel, execWithSudo, type SSHSession } from "./session.js";

const MAX_COLLECTED_BYTES = 64 * 1024 * 1024;

/** execChannel for output that is kept in memory: too much of it ends it. */
export const execCollected: typeof execChannel = (session, command, callback) =>
  execChannel(session, command, (error, stream) => {
    if (!error) {
      let bytes = 0;
      const count = (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > MAX_COLLECTED_BYTES) stream.destroy();
      };
      stream.on("data", count);
      stream.stderr?.on("data", count);
    }
    callback(error, stream);
  });

export interface CommandResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/**
 * Runs a command to its end, with `stdin` as its whole input when given.
 * Aborting closes its channel. Rejects only when it can't start or its channel
 * breaks.
 */
export function runCommand(
  session: SSHSession,
  command: string,
  { stdin, signal }: { stdin?: Buffer; signal?: AbortSignal } = {},
): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    execCollected(session, command, (error, stream) => {
      if (error) return reject(error);
      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      stream.on("data", (chunk: Buffer) => stdout.push(chunk));
      stream.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
      stream.on("error", reject);
      stream.on("close", (code: number | null) =>
        resolve({
          code,
          stdout: Buffer.concat(stdout).toString("utf8"),
          stderr: Buffer.concat(stderr).toString("utf8"),
        }),
      );
      const stop = () => {
        // Not every host confirms the close, so don't wait for it.
        reject(new Error("The request was cancelled"));
        stream.close();
      };
      signal?.addEventListener("abort", stop, { once: true });
      if (signal?.aborted) stop();
      else if (stdin) stream.end(stdin);
    });
  });
}

const DENIED = /permission denied|operation not permitted/i;

/** Runs a command, and once more with the saved sudo password when refused. */
async function runMaybeSudo(
  session: SSHSession,
  command: string,
): Promise<CommandResult> {
  const result = await runCommand(session, command);
  if (!session.sudoPassword || result.code === 0 || !DENIED.test(result.stderr))
    return result;
  const { code, stdout } = await execWithSudo(
    session,
    `sh -c ${shellQuote(command)}`,
    session.sudoPassword,
  );
  // sudo mixes both outputs, and a refused password is still a denial.
  if (code === 0) return { code, stdout, stderr: "" };
  return { code, stdout: "", stderr: `${result.stderr}${stdout}` };
}

/** Answers a request with how a command that prints SUCCESS went. */
export async function answerWithCommand(
  ctx: FeatureContext,
  res: Response,
  session: SSHSession,
  command: string,
  answer: {
    /** For a 500, like "Failed to create file". */
    label: string;
    /** For a 422 toast, like "File creation failed". */
    failed: string;
    denied: string;
    success: Record<string, unknown>;
    timeout?: { ms: number; error: string };
  },
): Promise<void> {
  const { timeout } = answer;
  const refuse = (status: number, error: string, message = error) => {
    if (res.headersSent) return;
    res.status(status).json({ error, toast: { type: "error", message } });
  };
  const timer =
    timeout && setTimeout(() => refuse(408, timeout.error), timeout.ms);
  session.activeOperations++;
  try {
    const { code, stdout, stderr } = await runMaybeSudo(session, command);
    if (code === 0 || stdout.includes("SUCCESS")) {
      if (!res.headersSent) res.json(answer.success);
    } else if (stderr.includes("Permission denied")) {
      refuse(403, `Permission denied: ${answer.denied}`);
    } else {
      ctx.log.error(`${answer.label}: exit ${code}: ${stderr.trim()}`);
      refuse(422, `Command failed: ${stderr}`, `${answer.failed}: ${stderr}`);
    }
  } catch (error) {
    ctx.log.error(answer.label, error as Error);
    sendRemoteFailure(res, answer.label, error);
  } finally {
    session.activeOperations--;
    session.lastActive = Date.now();
    clearTimeout(timer);
  }
}
