import { randomUUID } from "node:crypto";
import type { ClientChannel } from "ssh2";
import { shellQuote } from "../../../types/shell-quote.js";
import { sudoStdin, sudoStdinCommand } from "../shared/sudo.js";
import { execChannel, execWithSudo, type SSHSession } from "./session.js";

/** Whether the login was refused and a saved sudo password may help. */
export function canRetryWithSudo(session: SSHSession, error: unknown): boolean {
  return (error as { code?: unknown })?.code === 3 && !!session.sudoPassword;
}

/**
 * Opens a channel that runs `script` as root once `intro` was written to it.
 * The password goes over the same stdin, and sudo does not always read it, so
 * the shell skips everything up to a marker line.
 */
export async function openSudoChannel(
  session: SSHSession,
  script: string,
): Promise<{ stream: ClientChannel; intro: string }> {
  const password = session.sudoPassword ?? "";
  // A wrong password would make sudo read the body as the next guesses.
  const allowed = await execWithSudo(session, "true", password);
  if (allowed.code !== 0)
    throw Object.assign(new Error("Sudo was refused"), { code: 3 });
  const marker = randomUUID();
  const waiting = `l=; until [ "$l" = ${marker} ]; do IFS= read -r l || exit 1; done; ${script}`;
  const stream = await new Promise<ClientChannel>((resolve, reject) =>
    execChannel(
      session,
      sudoStdinCommand(`sh -c ${shellQuote(waiting)}`),
      (error, channel) => (error ? reject(error) : resolve(channel)),
    ),
  );
  return { stream, intro: `${sudoStdin(password)}${marker}\n` };
}

/** Runs `command` as root with `body` as its whole input. */
export async function sudoReceive(
  session: SSHSession,
  command: string,
  body: Buffer,
  onStream?: (stream: ClientChannel) => void,
): Promise<void> {
  const { stream, intro } = await openSudoChannel(session, command);
  await new Promise<void>((resolve, reject) => {
    let output = "";
    stream.on("data", (chunk: Buffer) => {
      if (output.length < 4096) output += chunk.toString("utf8");
    });
    stream.stderr.resume();
    stream.on("error", reject);
    stream.on("close", (code: number | null) => {
      if (code === 0) resolve();
      else reject(new Error(output.trim() || `exit ${code}`));
    });
    onStream?.(stream);
    stream.write(intro);
    stream.end(body);
  });
}
