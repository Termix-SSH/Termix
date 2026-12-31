import { posixStreamScript } from "../../hosts/scripts/shell.js";
import { execChannel, type SSHSession } from "./session.js";

/** The command could not be started on the host at all. */
export class NoShellError extends Error {
  constructor() {
    super("This host does not run commands");
    this.name = "NoShellError";
  }
}

export interface RunOptions {
  signal: AbortSignal;
  /** Return true once the script has said everything it will say. */
  onData: (chunk: Buffer) => boolean | void;
  /** Run as root with the session's sudo password, when one is set. */
  sudo?: boolean;
}

export interface RunResult {
  code: number | null;
  stderr: string;
}

const MAX_STDERR = 4096;
const CLOSE_AFTER_STOP_MS = 5000;

/**
 * Runs a script whose stdin stays open: closing it is how the script is told
 * to stop, on abort and after it is done.
 */
export function runStreamScript(
  session: SSHSession,
  script: string,
  { signal, onData, sudo = true }: RunOptions,
): Promise<RunResult> {
  const { command, stdin } = posixStreamScript(
    script,
    sudo ? (session.sudoPassword ?? "") : "",
  );
  return runStreamCommand(session, command, stdin, { signal, onData });
}

/** The same for a command line that is not a POSIX script, like PowerShell. */
export function runStreamCommand(
  session: SSHSession,
  command: string,
  stdin: string,
  { signal, onData }: Omit<RunOptions, "sudo">,
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return resolve({ code: null, stderr: "" });
    execChannel(session, command, (error, stream) => {
      if (error) return reject(new NoShellError());
      let stderr = "";
      let code: number | null = null;
      let forceClose: NodeJS.Timeout | undefined;
      const stop = () => {
        stream.end();
        forceClose ??= setTimeout(() => stream.close(), CLOSE_AFTER_STOP_MS);
      };
      signal.addEventListener("abort", stop, { once: true });
      stream.on("data", (chunk: Buffer) => {
        if (onData(chunk)) stop();
      });
      stream.stderr.on("data", (chunk: Buffer) => {
        if (stderr.length < MAX_STDERR) stderr += chunk.toString("utf8");
      });
      stream.on("exit", (exitCode: number | null) => {
        code = exitCode;
      });
      stream.on("error", (streamError: Error) => reject(streamError));
      stream.on("close", () => {
        clearTimeout(forceClose);
        signal.removeEventListener("abort", stop);
        resolve({ code, stderr });
      });
      if (stdin) stream.write(stdin);
      if (signal.aborted) stop();
    });
  });
}
