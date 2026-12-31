import type { Client, ClientChannel } from "ssh2";
import { endsWithSudoPrompt, MAX_SUDO_ANSWERS } from "./execution.js";
import type { OutputTail } from "./output.js";
import { CommandTimeoutError } from "./ssh-errors.js";

export class RunStoppedError extends Error {
  constructor() {
    super("The run was stopped");
  }
}

export interface CommandExit {
  exitCode: number | null;
  /** Set when a signal ended the command, like "SIGKILL". */
  signal?: string;
}

/** Ends the remote command too. Closing alone leaves a quiet one running. */
function kill(stream: ClientChannel): void {
  stream.signal?.("TERM");
  stream.close();
}

/**
 * Runs one command and collects what it prints. Rejects when it is stopped or
 * outlives the limit, after ending it on the host.
 */
export function runRemoteCommand(
  client: Client,
  command: string,
  options: {
    stdout: OutputTail;
    stderr: OutputTail;
    /** Answers sudo's password prompt, which needs a pty. */
    sudoPassword?: string;
    timeoutMs?: number;
    signal?: AbortSignal;
  },
): Promise<CommandExit> {
  const { stdout, stderr, sudoPassword, timeoutMs, signal } = options;
  return new Promise<CommandExit>((resolve, reject) => {
    if (signal?.aborted) return reject(new RunStoppedError());

    let channel: ClientChannel | undefined;
    let timeout: NodeJS.Timeout | undefined;
    let prompt = "";
    let sudoAnswers = 0;

    const finish = () => {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", stop);
    };
    const fail = (error: Error) => {
      finish();
      if (channel) kill(channel);
      reject(error);
    };
    const stop = () => fail(new RunStoppedError());
    signal?.addEventListener("abort", stop, { once: true });
    client.on("error", (error) => {
      finish();
      reject(error);
    });

    const onData = (stream: ClientChannel, data: Buffer) => {
      stdout.add(data);
      if (!sudoPassword || sudoAnswers >= MAX_SUDO_ANSWERS) return;
      prompt = (prompt + data.toString()).slice(-200);
      if (endsWithSudoPrompt(prompt)) {
        sudoAnswers++;
        prompt = "";
        stream.write(`${sudoPassword}\n`);
      }
    };

    const onExec = (error: Error | undefined, stream: ClientChannel) => {
      if (error) {
        finish();
        return reject(error);
      }
      // Stopped while the host was still starting it.
      if (signal?.aborted) return kill(stream);
      channel = stream;
      if (timeoutMs) {
        timeout = setTimeout(
          () =>
            fail(
              new CommandTimeoutError(timeoutMs, stdout.text(), stderr.text()),
            ),
          timeoutMs,
        );
      }
      stream.on("close", (exitCode: number | null, exitSignal?: string) => {
        finish();
        resolve({
          exitCode,
          ...(exitSignal ? { signal: exitSignal } : {}),
        });
      });
      stream.on("data", (data: Buffer) => onData(stream, data));
      stream.stderr.on("data", (data: Buffer) => stderr.add(data));
    };

    if (sudoPassword) client.exec(command, { pty: true }, onExec);
    else client.exec(command, onExec);
  });
}
