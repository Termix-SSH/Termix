// One command on a Docker session with its output as a stream, for tar data.
import type { ClientChannel } from "ssh2";
import { shellQuote } from "../../../hosts/scripts/index.js";
import { prepareExec } from "../docker-cli.js";
import type { DockerSession } from "../sessions.js";

const STDERR_LIMIT = 4096;
const TIMEOUT_MS = 10 * 60 * 1000;

export interface HostStream {
  channel: ClientChannel;
  /** Exit code and the start of stderr, once the command is done. */
  done: Promise<{ code: number; stderr: string }>;
  /** Stops reading; the command ends on the broken pipe. */
  stop(): void;
}

/**
 * Runs a script under sh. In sudo password mode the password is written first,
 * so whatever the caller writes after it reaches the script's own stdin.
 */
export function openHostStream(
  session: Pick<DockerSession, "client" | "cli">,
  script: string,
): Promise<HostStream> {
  return new Promise((resolve, reject) => {
    let run: ReturnType<typeof prepareExec>;
    try {
      run = prepareExec(session.cli, script);
    } catch (error) {
      return reject(error);
    }
    session.client.exec(`sh -c ${shellQuote(run.command)}`, (err, channel) => {
      if (err) return reject(err);
      let stderr = "";
      let code = 0;
      channel.stderr.on("data", (data: Buffer) => {
        if (stderr.length < STDERR_LIMIT) stderr += data.toString();
      });
      const timer = setTimeout(() => channel.close(), TIMEOUT_MS);
      const done = new Promise<{ code: number; stderr: string }>((finish) => {
        channel.on("exit", (status: number | null) => {
          code = status ?? 1;
        });
        channel.once("close", (status?: number | null) => {
          clearTimeout(timer);
          finish({ code: status ?? code, stderr });
        });
      });
      channel.on("error", () => {});
      if (run.stdin) channel.write(run.stdin);
      resolve({
        channel,
        done,
        stop: () => {
          clearTimeout(timer);
          channel.close();
        },
      });
    });
  });
}

/** Runs a script and returns its whole output as text. */
export async function captureHost(
  session: Pick<DockerSession, "client" | "cli">,
  script: string,
): Promise<{ code: number; stdout: string; stderr: string }> {
  const stream = await openHostStream(session, script);
  const chunks: Buffer[] = [];
  let size = 0;
  stream.channel.on("data", (data: Buffer) => {
    size += data.length;
    if (size > 32 * 1024 * 1024) return stream.stop();
    chunks.push(data);
  });
  stream.channel.end();
  const { code, stderr } = await stream.done;
  return { code, stderr, stdout: Buffer.concat(chunks).toString("utf8") };
}
