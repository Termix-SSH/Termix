import { once } from "node:events";
import type { Readable, Writable } from "node:stream";
import { LIMITS, checkEntries, tooManyEntries } from "../limits.js";
import {
  ioctlBody,
  ioctlOutput,
  SmbConnection,
  type SmbConnectOptions,
} from "./connection.js";
import {
  FILE_BOTH_DIRECTORY,
  FILE_ID_BOTH_DIRECTORY,
  readPage,
  type Listing,
  type SmbEntry,
} from "./listing.js";
import { bindRequest, readShares, shareEnumRequest } from "./shares.js";
import {
  Attribute,
  badAnswer,
  Command,
  HEADER,
  MAX_IO,
  pack,
  Reader,
  sliceAt,
  SmbStatusError,
  Status,
  utf16,
} from "./wire.js";

const Access = {
  readData: 0x1,
  writeData: 0x2,
  readAttributes: 0x80,
  writeAttributes: 0x100,
  delete: 0x10000,
  readControl: 0x20000,
  writeDac: 0x40000,
  synchronize: 0x100000,
} as const;
const Disposition = { open: 1, create: 2, overwriteIf: 5 } as const;
const Option = {
  directory: 0x1,
  nonDirectory: 0x40,
  openReparsePoint: 0x200000,
} as const;
const SHARE_ALL = 0x7;

const FILE_RENAME = 10;
const FILE_DISPOSITION = 13;
const DACL = 4;
const INFO_FILE = 1;
const INFO_SECURITY = 3;
const PIPE_TRANSCEIVE = 0x0011c017;

const LIST_BYTES = 65536;
/** How servers refuse a kind of listing they do not know. */
const NO_SUCH_LISTING = new Set<number>([
  Status.invalidInfoClass,
  Status.invalidParameter,
  Status.notSupported,
]);
/** File bytes on the way at once, in either direction. */
const WINDOW_BYTES = 8 * MAX_IO;
const MAX_REQUESTS = 32;
const MAX_SHARE_ANSWER = 1024 * 1024;

interface Tree {
  id: number;
  seal: boolean;
}

interface Handle {
  id: Buffer;
  size: number;
  attributes: number;
  tree: Tree;
}

interface UploadOptions {
  /** Only makes a new file, never writes over one. */
  exclusive?: boolean;
  onOpen?: () => void;
}

interface OpenOptions {
  access: number;
  disposition?: number;
  options?: number;
}

/** A path as the File Manager writes it. */
const shown = (path: string) => path.replaceAll("\\", "/");

/** Shares and files over one SMB connection. Paths use backslashes. */
export class SmbClient {
  private readonly trees = new Map<string, Promise<Tree>>();

  private constructor(private readonly connection: SmbConnection) {}

  static async connect(options: SmbConnectOptions): Promise<SmbClient> {
    return new SmbClient(await SmbConnection.open(options));
  }

  get closed(): boolean {
    return this.connection.closed;
  }

  close(): void {
    this.connection.close();
  }

  async ping(): Promise<void> {
    await this.connection.request(
      Command.echo,
      pack(["u16", 4], ["u16", 0]),
      "reach the server",
    );
  }

  /** Opens a share once and keeps it. */
  tree(share: string): Promise<Tree> {
    const key = share.toLowerCase();
    let tree = this.trees.get(key);
    if (!tree) {
      tree = this.connection.connectTree(share);
      this.trees.set(key, tree);
      tree.catch(() => this.trees.delete(key));
    }
    return tree;
  }

  /** The names of the disk shares, without the hidden ones. */
  async shares(): Promise<string[]> {
    return this.withFile(
      "IPC$",
      "srvsvc",
      "list the shares",
      { access: Access.readData | Access.writeData },
      async (pipe) => {
        const bound = await this.transceive(pipe, bindRequest());
        if (bound[2] !== 12) throw badAnswer();
        const shares = readShares(
          await this.transceive(pipe, shareEnumRequest()),
        );
        return shares.filter((name) => !name.endsWith("$"));
      },
    );
  }

  private async transceive(pipe: Handle, input: Buffer): Promise<Buffer> {
    const what = "list the shares";
    const reply = await this.connection.request(
      Command.ioctl,
      ioctlBody(PIPE_TRANSCEIVE, pipe.id, input, 65536),
      what,
      {
        treeId: pipe.tree.id,
        seal: pipe.tree.seal,
        allow: [Status.bufferOverflow],
      },
    );
    let data = ioctlOutput(reply.data);
    // A long answer comes in pieces, and the last one is marked.
    const parts: Buffer[] = [];
    let total = 0;
    for (;;) {
      while (data.length < 10 || data.length < data.readUInt16LE(8)) {
        const more = await this.readAt(pipe, 0, 65536, what);
        if (!more || more.length === 0) throw badAnswer();
        data = Buffer.concat([data, more]);
      }
      const length = data.readUInt16LE(8);
      if (length < 24 || data[0] !== 5) throw badAnswer();
      total += length;
      if (total > MAX_SHARE_ANSWER) throw badAnswer();
      const last = (data[3] & 2) !== 0;
      parts.push(
        parts.length ? data.subarray(24, length) : data.subarray(0, length),
      );
      if (last) return Buffer.concat(parts);
      data = data.subarray(length);
    }
  }

  private async open(
    share: string,
    path: string,
    what: string,
    { access, disposition = Disposition.open, options = 0 }: OpenOptions,
  ): Promise<Handle> {
    const tree = await this.tree(share);
    const name = utf16(path);
    const reply = await this.connection.request(
      Command.create,
      pack(
        ["u16", 57],
        ["u8", 0],
        ["u8", 0],
        // Impersonation, so the server checks this login's own rights.
        ["u32", 2],
        ["u64", 0],
        ["u64", 0],
        ["u32", access],
        ["u32", 0],
        ["u32", SHARE_ALL],
        ["u32", disposition],
        ["u32", options],
        ["u16", HEADER + 56],
        ["u16", name.length],
        ["u32", 0],
        ["u32", 0],
        // The body always has at least one byte here.
        ["raw", name.length ? name : Buffer.alloc(1)],
      ),
      what,
      { treeId: tree.id, seal: tree.seal },
    );
    const read = new Reader(reply.data, HEADER + 48);
    const size = read.size();
    const attributes = read.u32();
    return {
      id: Buffer.from(read.skip(4).bytes(16)),
      size,
      attributes,
      tree,
    };
  }

  private async closeFile(file: Handle, what: string): Promise<void> {
    await this.connection.request(
      Command.close,
      pack(["u16", 24], ["u16", 0], ["u32", 0], ["raw", file.id]),
      what,
      { treeId: file.tree.id, seal: file.tree.seal },
    );
  }

  private async withFile<T>(
    share: string,
    path: string,
    what: string,
    options: OpenOptions,
    work: (file: Handle) => Promise<T>,
  ): Promise<T> {
    const file = await this.open(share, path, what, options);
    let result: T;
    try {
      result = await work(file);
    } catch (error) {
      await this.closeFile(file, what).catch(() => {});
      throw error;
    }
    // Closing is what makes a delete or the last write final.
    await this.closeFile(file, what);
    return result;
  }

  stat(
    share: string,
    path: string,
  ): Promise<{ size: number; isDirectory: boolean }> {
    return this.withFile(
      share,
      path,
      `read ${shown(path)}`,
      { access: Access.readAttributes },
      async (file) => ({
        size: file.size,
        isDirectory: (file.attributes & Attribute.directory) !== 0,
      }),
    );
  }

  /** What is at a path, looking at a link itself. Null when nothing is. */
  async look(
    share: string,
    path: string,
  ): Promise<{ isDirectory: boolean; isLink: boolean } | null> {
    try {
      return await this.withFile(
        share,
        path,
        `read ${shown(path)}`,
        {
          access: Access.readAttributes,
          options: Option.openReparsePoint,
        },
        async ({ attributes }) => ({
          isDirectory: (attributes & Attribute.directory) !== 0,
          isLink: (attributes & Attribute.reparse) !== 0,
        }),
      );
    } catch (error) {
      const { status } = error as SmbStatusError;
      if (status === Status.notFound || status === Status.noSuchFile) {
        return null;
      }
      throw error;
    }
  }

  async list(share: string, path: string): Promise<SmbEntry[]> {
    return (await this.listRows(share, path, FILE_BOTH_DIRECTORY)).entries;
  }

  /** A listing with the ids of the folder and what is in it, for deleting. */
  async listIds(share: string, path: string): Promise<Listing> {
    try {
      return await this.listRows(share, path, FILE_ID_BOTH_DIRECTORY);
    } catch (error) {
      if (
        !(error instanceof SmbStatusError) ||
        !NO_SUCH_LISTING.has(error.status)
      ) {
        throw error;
      }
      return this.listRows(share, path, FILE_BOTH_DIRECTORY);
    }
  }

  private listRows(
    share: string,
    path: string,
    kind: number,
  ): Promise<Listing> {
    const what = `list ${shown(path) || share}`;
    return this.withFile(
      share,
      path,
      what,
      {
        access: Access.readData | Access.readAttributes,
        options: Option.directory,
      },
      async (folder) => {
        const listing: Listing = { entries: [] };
        let bytes = 0;
        const pattern = utf16("*");
        for (;;) {
          const reply = await this.connection.request(
            Command.queryDirectory,
            pack(
              ["u16", 33],
              ["u8", kind],
              ["u8", 0],
              ["u32", 0],
              ["raw", folder.id],
              ["u16", HEADER + 32],
              ["u16", pattern.length],
              ["u32", LIST_BYTES],
              ["raw", pattern],
            ),
            what,
            {
              treeId: folder.tree.id,
              seal: folder.tree.seal,
              payload: LIST_BYTES,
              allow: [Status.noMoreFiles, Status.noSuchFile],
            },
          );
          if (reply.status !== Status.success) return listing;
          const read = new Reader(reply.data, HEADER + 2);
          const page = sliceAt(reply.data, read.u16(), read.u32());
          bytes += page.length;
          if (bytes > LIMITS.listingBytes) throw tooManyEntries();
          readPage(page, kind, listing);
          checkEntries(listing.entries.length);
        }
      },
    );
  }

  /** The bytes at an offset, or null at the end of the file. */
  private async readAt(
    file: Handle,
    offset: number,
    length: number,
    what: string,
  ): Promise<Buffer | null> {
    const reply = await this.connection.request(
      Command.read,
      pack(
        ["u16", 49],
        ["u8", HEADER + 16],
        ["u8", 0],
        ["u32", length],
        ["u64", offset],
        ["raw", file.id],
        ["u32", 0],
        ["u32", 0],
        ["u32", 0],
        ["u32", 0],
        ["u8", 0],
      ),
      what,
      {
        treeId: file.tree.id,
        seal: file.tree.seal,
        payload: length,
        allow: [Status.endOfFile, Status.bufferOverflow],
      },
    );
    if (reply.status === Status.endOfFile) return null;
    const read = new Reader(reply.data, HEADER + 2);
    const at = read.u8();
    const size = read.skip(1).u32();
    if (size > length) throw badAnswer();
    return sliceAt(reply.data, at, size);
  }

  /** Writes a file into sink from byte start, several reads at a time. */
  async download(
    share: string,
    path: string,
    sink: Writable,
    start: number,
  ): Promise<void> {
    const what = `read ${shown(path)}`;
    await this.withFile(
      share,
      path,
      what,
      {
        access: Access.readData | Access.readAttributes,
        options: Option.nonDirectory,
      },
      async (file) => {
        let next = start;
        let waiting = 0;
        const reads: Array<{
          at: number;
          length: number;
          data: Promise<Buffer | null>;
        }> = [];
        for (;;) {
          while (next < file.size && reads.length < MAX_REQUESTS) {
            const length = Math.min(
              file.size - next,
              this.connection.ioSize("read"),
            );
            if (reads.length > 0 && waiting + length > WINDOW_BYTES) break;
            const data = this.readAt(file, next, length, what);
            // Seen below in order. An earlier one may fail first.
            data.catch(() => {});
            reads.push({ at: next, length, data });
            next += length;
            waiting += length;
          }
          const first = reads.shift();
          if (!first) return;
          waiting -= first.length;
          let { at, length } = first;
          let data = await first.data;
          for (;;) {
            // The file got shorter while we read it.
            if (!data || data.length === 0) {
              throw new SmbStatusError(Status.endOfFile, what);
            }
            if (sink.destroyed) throw new Error("The download was stopped");
            if (!sink.write(data)) await drained(sink);
            at += data.length;
            length -= data.length;
            if (length <= 0) break;
            data = await this.readAt(file, at, length, what);
          }
        }
      },
    );
  }

  /** Up to length bytes from start. */
  async readRange(
    share: string,
    path: string,
    start: number,
    length: number,
  ): Promise<Buffer> {
    const what = `read ${shown(path)}`;
    const chunks: Buffer[] = [];
    await this.withFile(
      share,
      path,
      what,
      {
        access: Access.readData | Access.readAttributes,
        options: Option.nonDirectory,
      },
      async (file) => {
        const end = Math.min(file.size, start + length);
        for (let at = start; at < end;) {
          const size = Math.min(end - at, this.connection.ioSize("read"));
          const data = await this.readAt(file, at, size, what);
          if (!data || data.length === 0) break;
          chunks.push(data);
          at += data.length;
        }
      },
    );
    return Buffer.concat(chunks);
  }

  /**
   * Writes source into a file, several writes at a time. Returns how many
   * bytes that were.
   */
  async upload(
    share: string,
    path: string,
    source: Readable,
    { exclusive = false, onOpen }: UploadOptions = {},
  ): Promise<number> {
    const what = `write ${shown(path)}`;
    return this.withFile(
      share,
      path,
      what,
      {
        access:
          Access.writeData | Access.readAttributes | Access.writeAttributes,
        disposition: exclusive ? Disposition.create : Disposition.overwriteIf,
        options: Option.nonDirectory,
      },
      async (file) => {
        onOpen?.();
        const writes = new Set<Promise<void>>();
        let waiting = 0;
        const failures: unknown[] = [];
        let offset = 0;
        for await (const chunk of source as AsyncIterable<Buffer>) {
          for (let at = 0; at < chunk.length;) {
            const part = chunk.subarray(
              at,
              at + this.connection.ioSize("write"),
            );
            while (
              writes.size >= MAX_REQUESTS ||
              (writes.size > 0 && waiting + part.length > WINDOW_BYTES)
            ) {
              await Promise.race(writes);
            }
            if (failures.length) throw failures[0];
            waiting += part.length;
            const write = this.writeAt(file, offset, part, what)
              .catch((error) => {
                failures.push(error);
              })
              .finally(() => {
                waiting -= part.length;
                writes.delete(write);
              });
            writes.add(write);
            at += part.length;
            offset += part.length;
          }
        }
        await Promise.all(writes);
        if (failures.length) throw failures[0];
        return offset;
      },
    );
  }

  private async writeAt(
    file: Handle,
    offset: number,
    data: Buffer,
    what: string,
  ): Promise<void> {
    const reply = await this.connection.request(
      Command.write,
      pack(
        ["u16", 49],
        ["u16", HEADER + 48],
        ["u32", data.length],
        ["u64", offset],
        ["raw", file.id],
        ["u32", 0],
        ["u32", 0],
        ["u16", 0],
        ["u16", 0],
        ["u32", 0],
      ),
      what,
      {
        treeId: file.tree.id,
        seal: file.tree.seal,
        payload: data.length,
        file: data,
      },
    );
    if (new Reader(reply.data, HEADER + 4).u32() !== data.length) {
      throw badAnswer();
    }
  }

  /** Creates one folder. One that is already there is fine. */
  async mkdir(share: string, path: string): Promise<void> {
    try {
      await this.withFile(
        share,
        path,
        `create ${shown(path)}`,
        {
          access: Access.readAttributes,
          disposition: Disposition.create,
          options: Option.directory,
        },
        async () => {},
      );
    } catch (error) {
      if ((error as SmbStatusError).status !== Status.nameCollision) {
        throw error;
      }
    }
  }

  private setInfo(
    file: Handle,
    kind: number,
    info: Buffer,
    what: string,
    type = INFO_FILE,
  ) {
    return this.connection.request(
      Command.setInfo,
      pack(
        ["u16", 33],
        ["u8", type],
        ["u8", kind],
        ["u32", info.length],
        ["u16", HEADER + 32],
        ["u16", 0],
        ["u32", type === INFO_SECURITY ? DACL : 0],
        ["raw", file.id],
        ["raw", info],
      ),
      what,
      { treeId: file.tree.id, seal: file.tree.seal },
    );
  }

  /** Gives a file the access rights of another one. */
  async copyAccess(share: string, from: string, to: string): Promise<void> {
    const what = `read the rights of ${shown(from)}`;
    const rights = await this.withFile(
      share,
      from,
      what,
      { access: Access.readControl },
      async (file) => {
        const reply = await this.connection.request(
          Command.queryInfo,
          pack(
            ["u16", 41],
            ["u8", INFO_SECURITY],
            ["u8", 0],
            ["u32", 65536],
            ["u16", 0],
            ["u16", 0],
            ["u32", 0],
            ["u32", DACL],
            ["u32", 0],
            ["raw", file.id],
            ["u8", 0],
          ),
          what,
          { treeId: file.tree.id, seal: file.tree.seal, payload: 65536 },
        );
        const read = new Reader(reply.data, HEADER + 2);
        return Buffer.from(sliceAt(reply.data, read.u16(), read.u32()));
      },
    );
    await this.withFile(
      share,
      to,
      `change the rights of ${shown(to)}`,
      { access: Access.writeDac },
      async (file) => {
        await this.setInfo(file, 0, rights, what, INFO_SECURITY);
      },
    );
  }

  /** Deletes a file, an empty folder, or a link itself. */
  async remove(share: string, path: string): Promise<void> {
    const what = `delete ${shown(path)}`;
    await this.withFile(
      share,
      path,
      what,
      {
        access: Access.delete | Access.readAttributes,
        options: Option.openReparsePoint,
      },
      async (file) => {
        await this.setInfo(file, FILE_DISPOSITION, Buffer.from([1]), what);
      },
    );
  }

  /** Only takes the place of another file with replace. */
  async rename(
    share: string,
    from: string,
    to: string,
    replace = false,
  ): Promise<void> {
    const what = `rename ${shown(from)}`;
    const name = utf16(to);
    await this.withFile(
      share,
      from,
      what,
      {
        access: Access.delete | Access.readAttributes | Access.synchronize,
        options: Option.openReparsePoint,
      },
      async (file) => {
        await this.setInfo(
          file,
          FILE_RENAME,
          pack(
            ["u8", replace ? 1 : 0],
            ["zero", 15],
            ["u32", name.length],
            ["raw", name],
          ),
          what,
        );
      },
    );
  }
}

/** Waits for room, or fails when the sink went away. */
async function drained(sink: Writable): Promise<void> {
  if (sink.destroyed) throw new Error("The download was stopped");
  const stop = new AbortController();
  try {
    await Promise.race([
      once(sink, "drain", { signal: stop.signal }),
      once(sink, "close", { signal: stop.signal }).then(() => {
        throw new Error("The download was stopped");
      }),
    ]);
  } finally {
    stop.abort();
  }
}
