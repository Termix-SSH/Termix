import type { Client, ClientChannel, SFTPWrapper } from "ssh2";
import { COMPOSE_FILES } from "../../hosts/scripts/index.js";
import { shellQuote } from "../../hosts/scripts/index.js";
import { prepareExec } from "./docker-cli.js";
import type { DockerSession } from "./sessions.js";

export const MAX_FILE_BYTES = 1024 * 1024;
export const MAX_OUTPUT_BYTES = 32 * 1024 * 1024;

interface CommandResult {
  code: number;
  output: string;
}

/** Stops at MAX_OUTPUT_BYTES, a host can print without end. */
function collectOutput(stream: ClientChannel): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    let output = "";
    const add = (data: Buffer) => {
      if (output.length > MAX_OUTPUT_BYTES) return;
      output += data.toString();
      if (output.length > MAX_OUTPUT_BYTES) {
        reject(new Error("The command printed too much"));
        stream.close();
      }
    };
    stream.on("data", add);
    stream.stderr.on("data", add);
    stream.on("close", (code: number | null) =>
      resolve({ code: code ?? 0, output }),
    );
    stream.on("error", reject);
  });
}

/**
 * Runs a command on a session and keeps stdout and stderr together, whatever
 * the exit code. In sudo password mode the password is the first stdin line.
 */
export function runCommand(
  session: Pick<DockerSession, "client" | "cli">,
  command: string,
  stdin?: string,
): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    let run: ReturnType<typeof prepareExec>;
    try {
      run = prepareExec(session.cli, command);
    } catch (error) {
      return reject(error);
    }
    session.client.exec(run.command, (err, stream) => {
      if (err) return reject(err);
      collectOutput(stream).then(resolve, reject);
      if (run.stdin) stream.write(run.stdin);
      if (stdin !== undefined) stream.end(stdin);
    });
  });
}

/**
 * Runs a whole script under sh, whatever the login shell is, and sends
 * `stdin` to it. Secrets go in `stdin`, which other users of the host can't
 * see, never in the script.
 */
export function runScript(
  session: Pick<DockerSession, "client" | "cli">,
  script: string,
  stdin = "",
): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    let run: ReturnType<typeof prepareExec>;
    try {
      run = prepareExec(session.cli, script);
    } catch (error) {
      return reject(error);
    }
    session.client.exec(`sh -c ${shellQuote(run.command)}`, (err, stream) => {
      if (err) return reject(err);
      collectOutput(stream).then(resolve, reject);
      if (run.stdin) stream.write(run.stdin);
      stream.end(stdin);
    });
  });
}

export function getSftp(client: Client): Promise<SFTPWrapper> {
  return new Promise((resolve, reject) => {
    client.sftp((err, sftp) => (err ? reject(err) : resolve(sftp)));
  });
}

export function sftpRead(
  sftp: SFTPWrapper,
  path: string,
): Promise<string | null> {
  return new Promise((resolve, reject) => {
    sftp.stat(path, (statErr, stats) => {
      if (statErr) return resolve(null);
      if (stats.size > MAX_FILE_BYTES) return reject(new Error("File too big"));
      sftp.readFile(path, (err, data) =>
        err ? reject(err) : resolve(data.toString("utf8")),
      );
    });
  });
}

export function sftpOp(
  run: (done: (err?: Error | null) => void) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    run((err) => (err ? reject(err) : resolve()));
  });
}

/** Writes through a temp file so a failed write never leaves half a file. */
export async function sftpWrite(
  sftp: SFTPWrapper,
  path: string,
  content: string | Buffer,
): Promise<void> {
  const tmp = `${path}.termix-tmp`;
  await sftpOp((done) => sftp.writeFile(tmp, content, done));
  try {
    await sftpOp((done) => sftp.rename(tmp, path, done));
  } catch {
    await sftpOp((done) => sftp.unlink(path, () => done()));
    await sftpOp((done) => sftp.rename(tmp, path, done));
  }
}

export function sftpDirs(sftp: SFTPWrapper, path: string): Promise<string[]> {
  return new Promise((resolve) => {
    sftp.readdir(path, (err, list) => {
      if (err) return resolve([]);
      resolve(
        list
          .filter((entry) => entry.attrs.isDirectory())
          .map((entry) => entry.filename),
      );
    });
  });
}

/** Finds the compose file of a managed stack folder, or null. */
export const findComposeFile = async (
  sftp: SFTPWrapper,
  dir: string,
): Promise<{ file: string; content: string } | null> => {
  for (const file of COMPOSE_FILES) {
    const content = await sftpRead(sftp, `${dir}/${file}`);
    if (content !== null) return { file, content };
  }
  return null;
};
