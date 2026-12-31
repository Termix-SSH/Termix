import { randomUUID } from "node:crypto";
import { dirname } from "node:path/posix";
import { shellQuote } from "../../../types/shell-quote.js";
import { runCommand } from "./exec-collected.js";
import { cleanUp } from "./leftovers.js";
import { joinPath } from "./open-session.js";
import type { SSHSession } from "./session.js";

const TAR = "Usually pre-installed on Linux/Unix systems";

interface Archiver {
  /** Links are stored as links, so a loop or a link out can't pull more in. */
  command: string;
  install: string;
  /** Exit codes for an archive that is there but lacks what could not be read. */
  partial: number[];
}

const tar = (flags: string): Archiver => ({
  command: `tar ${flags}`,
  install: TAR,
  partial: [1, 2],
});

const ARCHIVERS: Record<string, Archiver> = {
  zip: {
    command: "zip -qry",
    install: "apt install zip / yum install zip / brew install zip",
    partial: [18],
  },
  "tar.gz": tar("-czf"),
  tgz: tar("-czf"),
  "tar.bz2": tar("-cjf"),
  tbz2: tar("-cjf"),
  "tar.xz": tar("-cJf"),
  tar: tar("-cf"),
  "7z": {
    command: "7z a -y -snl",
    install: "apt install p7zip-full / yum install p7zip / brew install p7zip",
    partial: [1],
  },
};

/** tar has one exit code for a file it can't read and a disk that is full. */
const NOT_WRITTEN =
  /no space left|quota exceeded|file too large|write error|cannot write|wrote only|child returned|child died|cannot open: .*\.termix-|permission denied.*\.termix-|not found/i;

export type CompressResult =
  | { status: 200; archivePath: string }
  | { status: 403 | 409 | 422; error: string; archivePath?: string };

export const findArchiver = (format: unknown): Archiver | undefined =>
  typeof format === "string" && Object.hasOwn(ARCHIVERS, format)
    ? ARCHIVERS[format]
    : undefined;

/** The deepest folder that holds every path. */
function commonFolder(paths: string[]): string {
  const [first, ...rest] = paths.map((path) => dirname(path).split("/"));
  let same = first.length;
  for (const parts of rest)
    while (parts.slice(0, same).join("/") !== first.slice(0, same).join("/"))
      same--;
  return first.slice(0, same).join("/") || "/";
}

/**
 * Makes an archive. It gets its real name only when it is complete, and never
 * the name of a file that is there.
 */
export async function compress(
  session: SSHSession,
  archiver: Archiver,
  format: string,
  given: string[],
  archiveName: string,
): Promise<CompressResult> {
  const paths = given.map((path) => path.replace(/(?<=.)\/+$/, ""));
  const folder = commonFolder(paths);
  const archivePath = archiveName.includes("/")
    ? archiveName
    : joinPath(dirname(paths[0]), archiveName);
  // The programs add an extension of their own to a name without one.
  const part = joinPath(
    dirname(archivePath),
    `.termix-${randomUUID()}.${format}`,
  );
  const names = paths
    .map((path) =>
      shellQuote(`./${path.slice(folder === "/" ? 1 : folder.length + 1)}`),
    )
    .join(" ");
  const drop = () =>
    cleanUp(session, (open) =>
      runCommand(open, `rm -f -- ${shellQuote(part)}`),
    );

  // A script, since not every login shell is a POSIX one.
  const script = `if [ -e "$1" ] || [ -L "$1" ]; then exit 99; fi; cd "$2" && ${archiver.command} "$3" -- ${names} </dev/null`;
  let result;
  session.activeOperations++;
  try {
    result = await runCommand(
      session,
      `LC_ALL=C sh -c ${shellQuote(script)} sh ${shellQuote(archivePath)} ${shellQuote(folder)} ${shellQuote(part)}`,
    );
    const { code } = result;
    // zip says what went wrong on stdout.
    const reason = `${result.stderr.slice(-65536)}\n${result.stdout.slice(-4096)}`;
    if (code === 99) return taken();
    const partial =
      code !== null &&
      archiver.partial.includes(code) &&
      !NOT_WRITTEN.test(reason);
    if (code !== 0 && !partial) {
      await drop();
      return failure(archiver, code, reason);
    }
    const placed = await runCommand(
      session,
      `sh -c 'if [ -e "$2" ] || [ -L "$2" ]; then exit 99; fi; mv -- "$1" "$2"' sh ${shellQuote(part)} ${shellQuote(archivePath)}`,
    );
    if (placed.code !== 0) {
      await drop();
      return placed.code === 99
        ? taken()
        : failure(archiver, placed.code, placed.stderr);
    }
    if (!partial) return { status: 200, archivePath };
    return {
      status: 422,
      archivePath,
      error:
        "The archive was created, but some files could not be read and are missing from it",
    };
  } catch (error) {
    void drop();
    throw error;
  } finally {
    session.activeOperations--;
  }
}

const taken = (): CompressResult => ({
  status: 409,
  error: "A file with this name already exists. Choose another name",
});

function failure(
  archiver: Archiver,
  code: number | null,
  reason: string,
): CompressResult {
  if (/permission denied|read-only file system/i.test(reason))
    return {
      status: 403,
      error:
        "The SSH user does not have permission to create the archive or read all selected files",
    };
  if (code === 127 || /not found/.test(reason))
    return {
      status: 422,
      error: `Command '${archiver.command.split(" ")[0]}' not found on remote server. Please install it first: ${archiver.install}`,
    };
  if (/no space left|quota exceeded|file too large/i.test(reason))
    return { status: 422, error: "There is not enough free space on the host" };
  return { status: 422, error: "Failed to compress files" };
}
