import { randomUUID } from "node:crypto";
import type { Readable } from "node:stream";
import type { Response } from "express";
import type { ClientChannel, SFTPWrapper } from "ssh2";
import { shellQuote } from "../../../types/shell-quote.js";
import { isWindowsSftpPath } from "../shared/sftp-paths.js";
import { sendRemoteFailure } from "./error-message.js";
import { cleanUp } from "./leftovers.js";
import { execChannel, getSessionSftp, type SSHSession } from "./session.js";
import { promisifySftpStat, promisifySftpUnlink } from "./sftp-promisify.js";
import { openSudoChannel } from "./sudo-write-stream.js";
import {
  createPart,
  NoPartError,
  partSize,
  placePart,
} from "./upload-parts.js";

/**
 * Saves over a file go in two steps on the host itself: the new content is
 * collected in a private folder first, and only once every byte is there is it
 * copied into the file, with a copy of the old content at hand. Writing into
 * the same file keeps its owner, mode, links and container mounts.
 */

/** What the scripts print, so a refusal is told apart from no shell at all. */
const RAN = "TERMIX_RAN";
const SAVED = "TERMIX_SAVED";
const STAGED = "TERMIX_STAGED ";

const HEAD = `export LC_ALL=C; echo ${RAN}; d=; no() { echo "$1" >&2; [ -z "$d" ] || rm -rf "$d"; exit 1; }`;

const newStageName = () => `.termix-save-${randomUUID()}`;
const PARENT = `case "$t" in */*) b="\${t%/*}/";; *) b=./;; esac`;
/** Where the private folder may be. */
const PLACES = `"$b" "\${TMPDIR:-/tmp}/" /var/tmp/`;

/** Collects stdin in a new private folder $d, next to the target if it can. */
function stageScript(target: string, name = newStageName()): string {
  return [
    `t=${shellQuote(target)}`,
    `n=${name}`,
    PARENT,
    // The target itself says best why it may not be written.
    `if [ -d "$t" ]; then no "$t: Is a directory"; fi`,
    `if [ -f "$t" ]; then ( : >> "$t" ) || no "$t: could not be opened"; fi`,
    `for f in ${PLACES}; do if mkdir -m 700 "$f$n" 2>/dev/null; then d="$f$n"; break; fi; done`,
    `[ -n "$d" ] || no "No folder to write to"`,
    `cat > "$d/new" || no "Could not write the new content"`,
  ].join("; ");
}

/** Puts $d/new, which must have this size, into $t. */
function commitScript(size: number, overwrite: boolean): string {
  const failed = `no "Could not write $t"`;
  return [
    `[ "$(wc -c < "$d/new")" -eq ${size} ] || no "The new content is not complete"`,
    `trap "" HUP INT TERM PIPE`,
    `if [ -e "$t" ]; then ${[
      overwrite ? ":" : `no "$t: File exists"`,
      `k=; [ -u "$t" ] && k=u; [ -g "$t" ] && k="g$k"`,
      `if [ -f "$t" ] && [ -r "$t" ]; then cat "$t" > "$d/old" || no "No room to keep the old file while saving"; fi`,
      // A failed write puts the old content back; it needs no more room.
      `if ! cat "$d/new" > "$t"; then if [ -f "$d/old" ]; then cat "$d/old" > "$t" || cmp -s "$d/old" "$t" || { echo "The old file is kept as $d/old" >&2; exit 1; }; fi; ${failed}; fi`,
      `[ -z "$k" ] || chmod "$k+s" "$t"`,
    ].join("; ")}`,
    `elif [ -L "$t" ]; then cat "$d/new" > "$t" || ${failed}`,
    `else ( set -C; : > "$t" ) || ${failed}; cat "$d/new" > "$t" || { rm -f "$t"; ${failed}; }; fi`,
    `rm -rf "$d"`,
    `echo ${SAVED}`,
  ].join("; ");
}

/** The host has no usable shell, so nothing was done. */
export class NoSaveShellError extends Error {}

/** The host refused. The message is its own. */
export class SaveRefusedError extends Error {
  constructor(message: string) {
    super(message);
    if (/permission denied|operation not permitted/i.test(message))
      this.code = 3;
  }
  /** Like SFTP's own "permission denied". */
  code?: number;
}

interface ScriptRun {
  sudo: boolean;
  body: Readable | Buffer | null;
  onStream?: (stream: ClientChannel) => void;
}

/** Runs one script to its end and hands out what it printed. */
async function runSaveScript(
  session: SSHSession,
  script: string,
  { sudo, body, onStream }: ScriptRun,
): Promise<string> {
  const { stream, intro } = sudo
    ? await openSudoChannel(session, script)
    : {
        stream: await openChannel(session, `sh -c ${shellQuote(script)}`),
        intro: "",
      };
  return new Promise<string>((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    stream.on("data", (chunk: Buffer) => {
      if (stdout.length < 8192) stdout += chunk.toString("utf8");
    });
    stream.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < 8192) stderr += chunk.toString("utf8");
    });
    stream.on("error", reject);
    stream.on("close", (code: number | null | undefined) => {
      if (code === 0 && stdout.includes(RAN)) return resolve(stdout);
      if (typeof code !== "number")
        return reject(new Error("The connection was lost while saving"));
      if (stdout.includes(RAN)) {
        // sudo puts both outputs together.
        const said = stderr || stdout.replace(`${RAN}\n`, "");
        return reject(new SaveRefusedError(said.trim() || `exit ${code}`));
      }
      reject(
        sudo
          ? new SaveRefusedError("Permission denied")
          : new NoSaveShellError(),
      );
    });
    onStream?.(stream);
    if (intro) stream.write(intro);
    if (!body || Buffer.isBuffer(body)) stream.end(body ?? undefined);
    else {
      body.once("error", () => stream.destroy());
      body.pipe(stream);
    }
  });
}

function openChannel(
  session: SSHSession,
  command: string,
): Promise<ClientChannel> {
  return new Promise((resolve, reject) =>
    execChannel(session, command, (error, stream) =>
      error ? reject(new NoSaveShellError()) : resolve(stream),
    ),
  );
}

export interface StagedSave {
  /** Copies the content into the target. */
  commit: () => Promise<void>;
  /** Drops what was collected. */
  drop: () => void;
}

/**
 * Collects a stream on the host without touching the target. A link that goes
 * away looks like the end of the stream over there, so the byte count comes in
 * a second command.
 */
export async function stageSave(
  session: SSHSession,
  target: string,
  body: Readable,
  options: {
    sudo: boolean;
    overwrite: boolean;
    /** Shell that must pass before anything is written. */
    guard?: string;
    onStream?: (stream: ClientChannel) => void;
  },
): Promise<StagedSave> {
  const { sudo, overwrite, guard = "", onStream } = options;
  const name = newStageName();
  const drop = () =>
    cleanUp(session, (open) =>
      runSaveScript(
        open,
        `${HEAD}; t=${shellQuote(target)}; ${PARENT}; for f in ${PLACES}; do rm -rf "$f"${name}; done`,
        { sudo, body: null },
      ),
    );
  let bytes = 0;
  const out = await runSaveScript(
    session,
    `${HEAD}; ${guard}${stageScript(target, name)}; echo "${STAGED}$d"`,
    {
      sudo,
      body,
      onStream: (stream) => {
        // Listening starts the flow, so not before the channel is there.
        body.on("data", (chunk: Buffer) => {
          bytes += chunk.length;
        });
        onStream?.(stream);
      },
    },
  ).catch((error) => {
    // Without a shell or a permission nothing was made.
    if (!(
      error instanceof NoSaveShellError || error instanceof SaveRefusedError
    ))
      void drop();
    throw error;
  });
  const at = out.lastIndexOf(STAGED);
  const dir = out.slice(at + STAGED.length).replace(/\n$/, "");
  if (at < 0 || !dir.includes(".termix-save-")) throw new NoSaveShellError();
  const folder = `d=${shellQuote(dir)}; t=${shellQuote(target)}`;
  return {
    commit: async () => {
      if (!body.readableEnded) throw new Error("The upload was cut off");
      await runSaveScript(
        session,
        `${HEAD}; ${guard}${folder}; ${commitScript(bytes, overwrite)}`,
        { sudo, body: null },
      );
    },
    drop: () => void drop(),
  };
}

async function saveWithShell(
  session: SSHSession,
  target: string,
  content: Buffer,
  sudo: boolean,
): Promise<void> {
  const out = await runSaveScript(
    session,
    `${HEAD}; ${stageScript(target)}; ${commitScript(content.length, true)}`,
    { sudo, body: content },
  );
  if (!out.includes(SAVED)) throw new NoSaveShellError();
}

/** For hosts where only SFTP works: a part file takes the target's place. */
export async function saveOverSftp(
  sftp: SFTPWrapper,
  target: string,
  content: Buffer,
): Promise<void> {
  let place;
  try {
    place = await createPart(sftp, target, { overwrite: true });
  } catch (error) {
    if (!(error instanceof NoPartError)) throw error;
    const stats = await promisifySftpStat(sftp, target).catch(() => null);
    // Without a file there is nothing to lose, and SFTP's own error is best.
    if (!stats) return writeWhole(sftp, target, content);
    if (stats.isDirectory()) throw new Error("This is a folder");
    return saveInPlace(sftp, target, content);
  }
  try {
    await writeWhole(sftp, place.part, content);
    if ((await partSize(sftp, place.part)) !== content.length)
      throw new Error("The host did not keep all of the file");
    await placePart(sftp, place, { overwrite: true });
  } catch (error) {
    await promisifySftpUnlink(sftp, place.part).catch(() => {});
    throw error;
  }
}

function writeWhole(
  sftp: SFTPWrapper,
  path: string,
  content: Buffer,
): Promise<void> {
  return new Promise((resolve, reject) =>
    sftp.writeFile(path, content, (error) =>
      error ? reject(error) : resolve(),
    ),
  );
}

const MAX_KEPT_BYTES = 64 * 1024 * 1024;

/** The last way: the old content is kept in memory and put back on failure. */
async function saveInPlace(
  sftp: SFTPWrapper,
  target: string,
  content: Buffer,
): Promise<void> {
  const { size } = await promisifySftpStat(sftp, target);
  if (size > MAX_KEPT_BYTES)
    throw new Error("This file is too big to be replaced safely on this host");
  const old = await new Promise<Buffer>((resolve, reject) =>
    sftp.readFile(target, (error, data) =>
      error ? reject(error) : resolve(data),
    ),
  );
  try {
    await writeWhole(sftp, target, content);
  } catch (error) {
    await writeWhole(sftp, target, old).catch(() => {});
    throw error;
  }
}

/** Saves a whole file, as root when the login may not and a password is set. */
export async function saveFile(
  session: SSHSession,
  target: string,
  content: Buffer,
): Promise<void> {
  try {
    if (isWindowsSftpPath(target)) throw new NoSaveShellError();
    await saveWithShell(session, target, content, false);
    return;
  } catch (error) {
    if (error instanceof NoSaveShellError)
      return saveOverSftp(await getSessionSftp(session), target, content);
    const denied = (error as { code?: unknown }).code === 3;
    if (!denied || !session.sudoPassword) throw error;
  }
  await saveWithShell(session, target, content, true);
}

/** Changes whenever the file does. Undefined when SFTP can't look at it. */
export async function fileVersion(
  session: SSHSession,
  target: string,
): Promise<string | undefined> {
  try {
    const stats = await promisifySftpStat(
      await getSessionSftp(session),
      target,
    );
    return versionOf(stats);
  } catch {
    return undefined;
  }
}

export const versionOf = (stats: { mtime: number; size: number }): string =>
  `${stats.mtime}-${stats.size}`;

/** Answers a save that failed, with the host's own words when it gave some. */
export function sendSaveFailure(
  res: Response,
  label: string,
  error: unknown,
): void {
  if (res.headersSent) return;
  const denied = (error as { code?: unknown }).code === 3;
  if (!denied && !(error instanceof SaveRefusedError))
    return sendRemoteFailure(res, label, error);
  const text = `${label}: ${denied ? "Permission denied" : (error as Error).message}`;
  res.status(denied ? 403 : 422).json({
    error: text,
    needsSudo: denied,
    toast: { type: "error", message: text },
  });
}
