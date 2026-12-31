// The files of a container, a volume or an image, as the Files screen reads
// them. A running container runs ls through docker exec; everything else goes
// through docker cp tar streams, which work without a shell and when stopped.
// Volumes and images use a short lived helper container that is always removed.
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import path from "node:path";
import { PassThrough, type Readable, type Writable } from "node:stream";
import { once } from "node:events";
import { pipeline } from "node:stream/promises";
import { shellQuote } from "../../../hosts/scripts/index.js";
import {
  joinPath,
  type RemoteFs,
  type RemoteItem,
} from "../../file-manager/remote-fs/types.js";
import { partPathFor } from "../../file-manager/part-name.js";
import {
  RemoteStopError,
  RemoteTakenError,
} from "../../file-manager/remote-fs/limits.js";
import { containerCommand } from "../docker-cli.js";
import type { DockerSession } from "../sessions.js";
import { captureHost, openHostStream, type HostStream } from "./exec.js";
import {
  ArchiveLimitError,
  copyFileTo,
  readHead,
  readTree,
  TAR_END,
  tarHeader,
  tarPadding,
  UnsafeArchiveError,
  type TarNode,
  type TarTree,
} from "./tar.js";

export type TargetKind = "container" | "volume" | "image";

export interface FilesTarget {
  kind: TargetKind;
  /** A container id or name, a volume name or an image reference. */
  name: string;
}

export interface ContainerFsOptions {
  session: Pick<DockerSession, "client" | "cli">;
  target: FilesTarget;
  /** The image a volume or image helper is made from. */
  helperImage?: string;
  /** Whether the Docker session is still open. */
  alive: () => boolean;
  touch: () => void;
  canWrite: () => Promise<boolean>;
  /** Where uploads wait while their size is measured. */
  spoolDir: () => Promise<string>;
}

const MOUNT = "/termix-volume";
export const HELPER_LABEL = "termix.files";
const EXISTS_CODE = 17;
const STOPPED_TTL_MS = 5 * 60 * 1000;
const LIVE_TTL_MS = 10 * 1000;

/** A clean absolute path inside the target, never above its root. */
export function cleanPath(value: string): string {
  if (value.includes("\0")) throw new RemoteStopError("That path is not valid");
  return path.posix.resolve("/", value || "/");
}

function permissions(node: { type: string; mode: number }): string {
  const bits = "rwxrwxrwx";
  const kind =
    node.type === "directory" ? "d" : node.type === "link" ? "l" : "-";
  let out = "";
  for (let i = 0; i < 9; i++) {
    out += node.mode & (1 << (8 - i)) ? bits[i] : "-";
  }
  return kind + out;
}

function item(
  dir: string,
  name: string,
  node: TarNode,
  linksToFolder = false,
): RemoteItem {
  const type = linksToFolder ? "directory" : node.type;
  return {
    name,
    type,
    size: type === "file" ? node.size : undefined,
    modified: node.mtime ? new Date(node.mtime * 1000).toISOString() : "",
    modifiedTimestamp: node.mtime,
    permissions: permissions(node),
    owner: node.uname || String(node.uid),
    group: node.gname || String(node.gid),
    ...(node.linkTarget !== undefined ? { linkTarget: node.linkTarget } : {}),
    path: joinPath(dir, name),
    executable: node.type === "file" && (node.mode & 0o111) !== 0,
  };
}

/**
 * Lists one folder with a POSIX sh, find and stat. Records start with "//",
 * which no file name can hold, and links follow after a NUL.
 */
const LIST_SCRIPT = [
  'cd "$1" 2>/dev/null || exit 3',
  "find . -maxdepth 1 -mindepth 1 -exec stat -c '//%f|%s|%Y|%U|%G|%n' {} + || exit 4",
  "printf '\\000'",
  `find . -maxdepth 1 -mindepth 1 -type l -exec sh -c 'for f; do if [ -d "$f" ]; then t=d; else t=f; fi; printf "%s\\000%s\\000%s\\000" "$f" "$(readlink "$f")" "$t"; done' sh {} +`,
].join("\n");

/** Reads the output of LIST_SCRIPT, or null when it is not that. */
export function parseListing(dir: string, output: string): RemoteItem[] | null {
  const cut = output.indexOf("\0");
  if (cut < 0) return null;
  const links = new Map<string, { target: string; folder: boolean }>();
  const fields = output.slice(cut + 1).split("\0");
  for (let i = 0; i + 2 < fields.length; i += 3) {
    links.set(fields[i], {
      target: fields[i + 1],
      folder: fields[i + 2] === "d",
    });
  }
  const stats = output.slice(0, cut).replace(/\n$/, "");
  if (!stats) return [];
  if (!stats.startsWith("//")) return null;
  const out: RemoteItem[] = [];
  for (const record of stats.slice(2).split("\n//")) {
    const [hex, size, mtime, uname, gname, ...rest] = record.split("|");
    const full = rest.join("|");
    const raw = Number.parseInt(hex, 16);
    if (!full.startsWith("./") || !Number.isFinite(raw)) continue;
    const name = full.slice(2);
    if (!name || name === "." || name === ".." || name.includes("/")) continue;
    const bits = raw & 0o170000;
    const type =
      bits === 0o040000 ? "directory" : bits === 0o120000 ? "link" : "file";
    if (bits !== 0o040000 && bits !== 0o120000 && bits !== 0o100000) continue;
    const link = links.get(full);
    out.push(
      item(
        dir,
        name,
        {
          type,
          size: Number(size) || 0,
          mode: raw & 0o7777,
          uid: 0,
          gid: 0,
          uname: uname === "UNKNOWN" ? "" : uname,
          gname: gname === "UNKNOWN" ? "" : gname,
          mtime: Number(mtime) || 0,
          ...(link ? { linkTarget: link.target } : {}),
        },
        link?.folder === true,
      ),
    );
  }
  return out;
}

/** Whether a link in a listed tree ends at a folder. Unknown targets are not. */
function linksToFolder(
  tree: TarTree,
  folder: string,
  target: string,
  root: string,
): boolean {
  let at = path.posix.resolve("/", root, folder, target);
  for (let hops = 0; hops < 8; hops++) {
    const rel = path.posix.relative(root, at);
    if (rel.startsWith("..")) return false;
    if (tree.has(rel)) return true;
    const parts = rel.split("/");
    const node = tree
      .get(parts.slice(0, -1).join("/"))
      ?.get(parts[parts.length - 1]);
    if (node?.type !== "link") return false;
    at = path.posix.resolve(
      "/",
      root,
      parts.slice(0, -1).join("/"),
      node.linkTarget ?? "",
    );
  }
  return false;
}

const GONE = "That file or folder no longer exists";

/** What docker said, in our own words where we know it. */
function hostError(stderr: string): Error {
  if (/No such container:path|Could not find the file/i.test(stderr)) {
    return new RemoteStopError(GONE);
  }
  if (/No such container/i.test(stderr)) {
    return new RemoteStopError("The container no longer exists");
  }
  if (/no such volume/i.test(stderr)) {
    return new RemoteStopError("The volume no longer exists");
  }
  if (/No such image/i.test(stderr)) {
    return new RemoteStopError("The image is no longer on the host");
  }
  if (/no such file or directory|not a directory/i.test(stderr)) {
    return new RemoteStopError(GONE);
  }
  if (
    /read-only file system|volume is read-only|marked read-only/i.test(stderr)
  ) {
    return new RemoteStopError("That folder is read only");
  }
  return new Error(stderr.trim() || "Docker could not do that");
}

export function createContainerFs(options: ContainerFsOptions): RemoteFs {
  const { session, target, helperImage, canWrite } = options;
  let closed = false;
  const trees = new Map<string, { until: number; tree: TarTree }>();
  /** Folders being copied out now, so two askers share one copy. */
  const reading = new Map<string, Promise<TarTree>>();

  const docker = (args: string) => containerCommand(session.cli, args);

  const open = () => {
    if (closed || !options.alive()) {
      throw new RemoteStopError("The Docker session has ended");
    }
    options.touch();
  };

  /** Where a path is for docker cp: the container itself or the helper. */
  const inHelper = (p: string) =>
    target.kind === "volume" ? (p === "/" ? MOUNT : `${MOUNT}${p}`) : p;

  const mount = (write: boolean) =>
    `-v ${shellQuote(`${target.name}:${MOUNT}:${write ? "nocopy" : "ro,nocopy"}`)}`;

  /**
   * A shell script that gives `run` the reference docker cp takes for this
   * target. Volumes and images get a helper container that is never started
   * and is removed when the script ends.
   */
  const withRef = (run: (ref: string) => string, write = false): string => {
    if (target.kind === "container") return run(shellQuote(target.name));
    const create =
      target.kind === "volume"
        ? // Without the check docker would make a new, empty volume.
          `${docker(`volume inspect ${shellQuote(target.name)}`)} >/dev/null || exit 1\n` +
          `c=$(${docker(`create --pull never --label ${HELPER_LABEL}=1 --network none ${mount(write)} ${shellQuote(helperImage ?? "")} /termix-files`)}) || exit 1`
        : `c=$(${docker(`create --pull never --label ${HELPER_LABEL}=1 --network none ${shellQuote(target.name)} /termix-files`)}) || exit 1`;
    return [
      create,
      `trap '${docker('rm -f -v "$c"').replace(/'/g, `'\\''`)} >/dev/null 2>&1' EXIT`,
      "trap 'exit 1' HUP INT PIPE TERM",
      run('"$c"'),
    ].join("\n");
  };

  /** `docker cp ref:source -` */
  const copyOut = (source: string, follow: boolean): Promise<HostStream> =>
    openHostStream(
      session,
      withRef((ref) =>
        docker(`cp ${follow ? "-L " : ""}${ref}:${shellQuote(source)} -`),
      ),
    ).then((stream) => {
      stream.channel.end();
      return stream;
    });

  /**
   * Reads a copy out stream. When nothing usable arrived, or it broke off, the
   * host's exit code says why.
   */
  const readCopy = async <T>(
    source: string,
    follow: boolean,
    read: (input: AsyncIterable<Uint8Array>) => Promise<T>,
    empty: (value: T) => boolean,
  ): Promise<T> => {
    const stream = await copyOut(source, follow);
    let result: { value: T } | { error: unknown };
    try {
      result = {
        value: await read(stream.channel as AsyncIterable<Uint8Array>),
      };
    } catch (error) {
      result = { error };
    }
    if ("value" in result && !empty(result.value)) {
      stream.stop();
      return result.value;
    }
    if (
      "error" in result &&
      (result.error instanceof ArchiveLimitError ||
        result.error instanceof UnsafeArchiveError)
    ) {
      stream.stop();
      throw new RemoteStopError(result.error.message);
    }
    stream.channel.resume();
    const timer = setTimeout(() => stream.stop(), 5000);
    const { code, stderr } = await stream.done;
    clearTimeout(timer);
    if (code !== 0 && stderr.trim()) throw hostError(stderr);
    if ("error" in result) throw result.error;
    return result.value;
  };

  const head = (p: string, follow = false) =>
    readCopy(inHelper(p), follow, readHead, (node) => node === null);

  const listTree = async (dir: string): Promise<RemoteItem[]> => {
    for (const [root, cached] of trees) {
      if (Date.now() > cached.until) {
        trees.delete(root);
        continue;
      }
      const rel = path.posix.relative(root, dir);
      if (rel.startsWith("..")) continue;
      const found = cached.tree.get(rel);
      if (found) return toItems(cached.tree, root, rel, dir, found);
    }
    let read = reading.get(dir);
    if (!read) {
      const started = copyTree(dir).finally(() => {
        if (reading.get(dir) === started) reading.delete(dir);
      });
      reading.set(dir, started);
      read = started;
    }
    const tree = await read;
    return toItems(tree, dir, "", dir, tree.get("") ?? new Map());
  };

  const copyTree = async (dir: string): Promise<TarTree> => {
    const base = inHelper(dir).replace(/\/$/, "");
    const ttl = (await running()) ? LIVE_TTL_MS : STOPPED_TTL_MS;
    const tree = await readCopy(
      `${base}/.`,
      false,
      (input) => readTree(input),
      (value) => value.size === 1 && value.get("")?.size === 0,
    );
    trees.set(dir, {
      until:
        target.kind === "image" ? Number.MAX_SAFE_INTEGER : Date.now() + ttl,
      tree,
    });
    return tree;
  };

  const toItems = (
    tree: TarTree,
    root: string,
    rel: string,
    dir: string,
    nodes: Map<string, TarNode>,
  ) =>
    [...nodes].map(([name, node]) =>
      item(
        dir,
        name,
        node,
        node.type === "link" &&
          linksToFolder(tree, rel, node.linkTarget ?? "", root),
      ),
    );

  /** Runs the list script inside a running container or a volume helper. */
  const listWithShell = async (dir: string): Promise<RemoteItem[] | null> => {
    const script = `${shellQuote(LIST_SCRIPT)} sh ${shellQuote(inHelper(dir))}`;
    const command =
      target.kind === "container"
        ? docker(`exec ${shellQuote(target.name)} sh -c ${script}`)
        : `${docker(`volume inspect ${shellQuote(target.name)}`)} >/dev/null || exit 1\n` +
          docker(
            `run --rm --pull never --label ${HELPER_LABEL}=1 --network none ${mount(false)} --entrypoint sh ${shellQuote(helperImage ?? "")} -c ${script}`,
          );
    const result = await captureHost(session, command);
    return result.code === 0 ? parseListing(dir, result.stdout) : null;
  };

  const running = async () => {
    if (target.kind !== "container") return false;
    const result = await captureHost(
      session,
      docker(
        `inspect --format '{{.State.Running}}' ${shellQuote(target.name)}`,
      ),
    );
    if (result.code !== 0) throw hostError(result.stderr);
    return result.stdout.trim() === "true";
  };

  const checkWrite = async () => {
    if (target.kind === "image") {
      throw new RemoteStopError("Images are read only");
    }
    if (!(await canWrite())) {
      throw new RemoteStopError(
        "You need edit access to this host to change files",
      );
    }
    trees.clear();
    reading.clear();
  };

  /** The entry at a path, or null when there is none. */
  const lookup = (p: string) =>
    head(p).catch((error) => {
      if ((error as Error).message === GONE) return null;
      throw error;
    });

  /** Where a write to `p` lands, so editing a link changes what it points to. */
  const followLinks = async (p: string) => {
    let at = p;
    for (let hops = 0; hops < 8; hops++) {
      const node = await lookup(at);
      if (node?.type !== "link") return { at, node };
      const next = path.posix.resolve(
        inHelper(path.posix.dirname(at)),
        node.linkTarget ?? "",
      );
      if (target.kind !== "volume") {
        at = next;
        continue;
      }
      if (next !== MOUNT && !next.startsWith(`${MOUNT}/`)) {
        throw new RemoteStopError("That link points outside the volume");
      }
      at = next.slice(MOUNT.length) || "/";
    }
    throw new RemoteStopError("That link leads nowhere");
  };

  /** Sends one tar entry, and its content, into a folder. */
  const putEntry = async (
    folder: string,
    header: Uint8Array,
    content?: { file: string; size: number },
  ) => {
    const stream = await openHostStream(
      session,
      withRef(
        (ref) => docker(`cp - ${ref}:${shellQuote(inHelper(folder))}`),
        true,
      ),
    );
    const input = stream.channel as Writable;
    // docker cp can give up halfway, on a full disk for one.
    const ended = new AbortController();
    void stream.done.finally(() => ended.abort()).catch(() => undefined);
    const send = async (chunk: Uint8Array) => {
      if (!input.write(chunk)) {
        await once(input, "drain", { signal: ended.signal });
      }
    };
    stream.channel.resume();
    try {
      await send(header);
      if (content) {
        for await (const chunk of createReadStream(content.file)) {
          await send(chunk as Buffer);
        }
        await send(tarPadding(content.size));
      }
      input.end(TAR_END);
    } catch (error) {
      if (!ended.signal.aborted) throw error;
    }
    const { code, stderr } = await stream.done;
    if (code !== 0) throw hostError(stderr);
  };

  const makeFolder = async (dir: string): Promise<void> => {
    if (dir === "/") return;
    const existing = await lookup(dir);
    if (existing) {
      if (existing.type === "file") {
        throw new RemoteStopError("A file with that name is already there");
      }
      return;
    }
    const parent = path.posix.dirname(dir);
    let above = parent === "/" ? null : await lookup(parent);
    if (parent !== "/" && !above) {
      await makeFolder(parent);
      above = await lookup(parent);
    }
    await putEntry(
      parent,
      tarHeader({
        path: path.posix.basename(dir),
        type: "Directory",
        size: 0,
        mode: 0o755,
        uid: above?.uid ?? 0,
        gid: above?.gid ?? 0,
      }),
    );
  };

  /** rm and mv need a shell in a running container or a volume helper. */
  const shellWrite = async (script: string, args: string[]) => {
    const quoted = `${shellQuote(script)} sh ${args.map((arg) => shellQuote(inHelper(arg))).join(" ")}`;
    let command: string;
    if (target.kind === "volume") {
      command =
        `${docker(`volume inspect ${shellQuote(target.name)}`)} >/dev/null || exit 1\n` +
        docker(
          `run --rm --pull never --label ${HELPER_LABEL}=1 --network none ${mount(true)} --entrypoint sh ${shellQuote(helperImage ?? "")} -c ${quoted}`,
        );
    } else {
      if (!(await running())) {
        throw new RemoteStopError(
          "Start the container to delete or rename files in it",
        );
      }
      command = docker(`exec ${shellQuote(target.name)} sh -c ${quoted}`);
    }
    const result = await captureHost(session, command);
    if (result.code === EXISTS_CODE) {
      throw new RemoteTakenError();
    }
    if (result.code !== 0) {
      if (
        /executable file not found|not found in \$PATH/i.test(result.stderr)
      ) {
        throw new RemoteStopError(
          "There is no shell here, so files can't be deleted or renamed",
        );
      }
      throw hostError(result.stderr);
    }
  };

  /** Whether rm and mv work in a folder right now. */
  const hasShell = async (folder: string) => {
    if (target.kind === "volume" && !helperImage) return false;
    try {
      await shellWrite('test -w "$1"', [folder]);
      return true;
    } catch {
      return false;
    }
  };

  const read = async (
    file: string,
    sink: Writable,
    start: number,
    length?: number,
  ) => {
    open();
    const found = await readCopy(
      inHelper(cleanPath(file)),
      true,
      (input) => copyFileTo(input, sink, start, length),
      (copied) => !copied,
    );
    if (!found) throw new RemoteStopError("That file no longer exists");
  };

  return {
    get closed() {
      return closed || !options.alive();
    },
    close: () => {
      closed = true;
      trees.clear();
    },
    home: async () => "/",
    ping: async () => open(),

    list: async (dir) => {
      open();
      const clean = cleanPath(dir);
      const shell =
        target.kind === "container" ||
        (target.kind === "volume" && helperImage);
      if (shell) {
        const listed = await listWithShell(clean);
        if (listed) return listed;
      }
      return listTree(clean);
    },

    downloadTo: (sink, file, start) => read(file, sink, start),

    readRange: async (file, start, length) => {
      const sink = new PassThrough();
      const chunks: Buffer[] = [];
      sink.on("data", (chunk: Buffer) => chunks.push(chunk));
      await read(file, sink, start, length);
      return Buffer.concat(chunks);
    },

    size: async (file) => {
      open();
      return (await head(cleanPath(file), true))?.size ?? 0;
    },

    uploadFrom: async (source: Readable, file, overwrite = true) => {
      let dir: string | null = null;
      try {
        open();
        await checkWrite();
        const clean = cleanPath(file);
        if (clean === "/") throw new RemoteStopError("That path is not valid");
        dir = await mkdtemp(path.join(await options.spoolDir(), "upload-"));
        const spool = path.join(dir, "file");
        await pipeline(source, createWriteStream(spool, { mode: 0o600 }));
        const { size } = await stat(spool);
        const { at, node: existing } = await followLinks(clean);
        const parent = path.posix.dirname(at);
        if (existing && !overwrite) throw new RemoteTakenError();
        if (existing?.type === "directory") {
          throw new RemoteStopError("A folder with that name is already there");
        }
        const like = existing ?? (parent === "/" ? null : await lookup(parent));
        // docker cp removes the old file before it writes the new one.
        const part =
          existing && (await hasShell(parent)) ? partPathFor(at) : null;
        try {
          await putEntry(
            parent,
            tarHeader({
              path: path.posix.basename(part ?? at),
              type: "File",
              size,
              mode: existing ? existing.mode : 0o644,
              uid: like?.uid ?? 0,
              gid: like?.gid ?? 0,
            }),
            { file: spool, size },
          );
          if (part) await shellWrite('mv -f -- "$1" "$2"', [part, at]);
        } catch (error) {
          if (part) await shellWrite('rm -f -- "$1"', [part]).catch(() => {});
          throw error;
        }
        trees.clear();
      } catch (error) {
        // The request body has to be read or the upload hangs.
        source.resume();
        throw error;
      } finally {
        if (dir) await rm(dir, { recursive: true, force: true });
      }
    },

    mkdir: async (folder) => {
      open();
      await checkWrite();
      await makeFolder(cleanPath(folder));
      trees.clear();
    },

    remove: async (file) => {
      open();
      await checkWrite();
      const clean = cleanPath(file);
      if (clean === "/") throw new RemoteStopError("The top folder stays");
      await shellWrite('rm -rf -- "$1"', [clean]);
    },

    rename: async (from, to) => {
      open();
      await checkWrite();
      const source = cleanPath(from);
      const dest = cleanPath(to);
      if (source === "/" || dest === "/") {
        throw new RemoteStopError("The top folder stays");
      }
      await shellWrite(
        `if [ -e "$2" ] || [ -L "$2" ]; then exit ${EXISTS_CODE}; fi; mv -- "$1" "$2"`,
        [source, dest],
      );
    },
  };
}
