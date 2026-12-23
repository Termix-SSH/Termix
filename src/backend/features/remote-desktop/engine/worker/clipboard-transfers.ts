import { encode, Status } from "../protocol.js";
import type { LogLevel } from "../messages.js";
import {
  checkFiles,
  CLIPBOARD_FILE_LIMITS,
  type ClipboardFile,
} from "./clipboard-files.js";
import type { Output } from "./output.js";
import type { Settings } from "./remote.js";

/** Tells the owner's page what this session can do. */
export const SESSION_OPCODE = "termix-session";
/** The page answers with this argv value once it knows the opcode above. */
export const PAGE_ARGUMENT = "termix-page";
/** The files copied in the session: an id and a JSON list, empty when gone. */
export const FILES_OPCODE = "termix-clipboard-files";
/** The page offers files: a JSON object with an id and a list. */
export const OFFER_ARGUMENT = "termix-clipboard-offer";
/** Says why an offer was refused, or that it was taken. */
export const OFFERED_OPCODE = "termix-clipboard-offered";
/** Asks the page for part of an offered file. */
export const READ_OPCODE = "termix-clipboard-read";
/** The answer, an argv stream named after the request. */
export const DATA_ARGUMENT = "termix-clipboard-data:";
/** The Guacamole object the copied files are read from. The drive is 1. */
export const CLIPBOARD_OBJECT = 2;

/** A picture from the page, as PNG. */
export const PICTURE_LIMIT = 32 * 1024 * 1024;
/** The most one answer to the server holds. Windows asks for far less. */
export const READ_LIMIT = 16 * 1024 * 1024;
const READ_AHEAD = 256 * 1024;
const BLOB_SIZE = 6048;
/** Blobs on their way to the page before one has to be taken. */
const WINDOW = 128;
const PAGE_WAIT_MS = 30_000;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export interface ClipboardLimits {
  pictureOut: boolean;
  filesOut: boolean;
  pictureIn: boolean;
  filesIn: boolean;
}

export function clipboardLimits(settings: Settings): ClipboardLimits {
  const copy = !settings.bool("disable-copy");
  const paste = !settings.bool("disable-paste") && !settings.bool("read-only");
  return {
    pictureOut: copy,
    filesOut: copy && !settings.bool("disable-download"),
    pictureIn: paste,
    filesIn: paste && !settings.bool("disable-upload"),
  };
}

/** The remote side's clipboard, for a protocol that carries more than text. */
export interface ClipboardPeer {
  /** Which kinds to fetch when the server copies them. */
  wants(pictures: boolean, files: boolean): void;
  setPicture(png: Buffer): void;
  /** False when the server takes no files. */
  setFiles(offer: LocalOffer): boolean;
  /** Part of a copied file. A length of 0 reads its size, as 8 bytes. */
  read(
    index: number,
    offset: number,
    length: number,
    lock: number | undefined,
  ): Promise<Buffer | null>;
}

/** Files the owner's page can hand over. */
export interface LocalOffer {
  id: string;
  files: (ClipboardFile & { index: number })[];
}

interface Outgoing {
  stream: number;
  size: number;
  offset: number;
  unacked: number;
  buffered: Buffer;
  busy: boolean;
  closed: boolean;
  read(offset: number, length: number): Promise<Buffer | null>;
}

interface Copied {
  id: string;
  files: (ClipboardFile & { index: number })[];
  lock: number | undefined;
}

/**
 * Pictures and files between the session's clipboard and its owner's page.
 * Every limit is checked here, whatever the page shows or sends. Nobody but
 * the owner gets or gives any of it.
 */
export class ClipboardTransfers {
  private readonly limits: ClipboardLimits;
  private owner: string | null = null;
  private copied: Copied | null = null;
  private copies = 0;
  private readonly outgoing = new Map<number, Outgoing>();
  private reads = 0;
  private readonly waiting = new Map<
    string,
    { length: number; done(data: Buffer | null): void }
  >();

  constructor(
    private readonly out: Output,
    settings: Settings,
    private readonly peer: ClipboardPeer,
    private readonly log: (
      level: LogLevel,
      message: string,
      meta?: Record<string, unknown>,
    ) => void,
  ) {
    this.limits = clipboardLimits(settings);
  }

  get allowed(): ClipboardLimits {
    return this.limits;
  }

  /** The owner's page can show pictures and files. */
  open(owner: string): void {
    if (this.owner) return;
    this.owner = owner;
    const { pictureOut, filesOut } = this.limits;
    if (filesOut) {
      this.out.to(
        owner,
        encode("filesystem", CLIPBOARD_OBJECT, "termix:clipboard"),
      );
    }
    this.peer.wants(pictureOut, filesOut);
  }

  close(): void {
    for (const file of [...this.outgoing.values()]) this.finish(file);
    for (const { done } of [...this.waiting.values()]) done(null);
    this.owner = null;
    this.copied = null;
  }

  // From the session to the page

  remotePicture(png: Buffer): void {
    if (!this.owner || !this.limits.pictureOut) return;
    if (png.length > PICTURE_LIMIT) {
      this.log("info", "A copied picture is too large to send", {
        bytes: png.length,
      });
      return;
    }
    // A newer picture takes the place of one still on its way.
    const stream = this.out.openStream();
    this.out.to(this.owner, encode("clipboard", stream, "image/png"));
    this.begin(stream, png.length, async (offset, length) =>
      png.subarray(offset, offset + length),
    );
  }

  remoteFiles(list: unknown, lock: number | undefined): void {
    if (!this.owner || !this.limits.filesOut) return;
    const checked = checkFiles(list);
    if ("refused" in checked) {
      this.log("info", "The copied files are over the limit", {
        reason: checked.refused,
      });
      this.out.to(this.owner, encode(FILES_OPCODE, "", "[]", checked.refused));
      return;
    }
    if (checked.files.length === 0) return;
    this.copied = { id: String(++this.copies), files: checked.files, lock };
    this.out.to(
      this.owner,
      encode(
        FILES_OPCODE,
        this.copied.id,
        JSON.stringify(
          checked.files.map(({ path, size, modified, directory }) => ({
            path,
            size,
            modified,
            directory,
          })),
        ),
        "",
      ),
    );
  }

  /** The session copied something else. Files being read go on. */
  remoteGone(): void {
    if (!this.copied || !this.owner) return;
    this.copied = null;
    this.out.to(this.owner, encode(FILES_OPCODE, "", "[]", ""));
  }

  /** The page reads a copied file: "copy id/position in the list". */
  get(user: string, name: string): void {
    if (user !== this.owner || !this.limits.filesOut) return;
    const [id, position] = name.replace(/^\//, "").split("/");
    const copied = this.copied;
    const file =
      copied?.id === id && /^\d+$/.test(position ?? "")
        ? copied.files[Number(position)]
        : undefined;
    const stream = this.out.openStream();
    if (!copied || !file || file.directory) {
      this.body(user, stream, name, 0);
      this.out.to(user, encode("end", stream));
      this.out.closeStream(stream);
      return;
    }
    const { index } = file;
    const { lock } = copied;
    void this.sizeOf(file, lock).then((size) => {
      if (this.owner !== user) return;
      this.body(user, stream, name, size);
      this.begin(stream, size, (offset, length) =>
        this.peer.read(index, offset, length, lock),
      );
    });
  }

  private async sizeOf(
    file: ClipboardFile & { index: number },
    lock: number | undefined,
  ): Promise<number> {
    if (file.size !== null) return file.size;
    const answer = await this.peer.read(file.index, 0, 0, lock);
    if (answer?.length !== 8) return 0;
    const size = Number(answer.readBigUInt64LE());
    return size <= CLIPBOARD_FILE_LIMITS.bytes ? size : 0;
  }

  private body(user: string, stream: number, name: string, size: number) {
    this.out.to(
      user,
      encode(
        "body",
        CLIPBOARD_OBJECT,
        stream,
        `application/octet-stream;size=${size}`,
        name,
      ),
    );
  }

  private begin(stream: number, size: number, read: Outgoing["read"]): void {
    const file: Outgoing = {
      stream,
      size,
      offset: 0,
      unacked: 0,
      buffered: Buffer.alloc(0),
      busy: false,
      closed: false,
      read,
    };
    this.outgoing.set(stream, file);
    void this.send(file);
  }

  /** Whether the acknowledgement was for a stream of ours. */
  ack(user: string, index: number, status: number): boolean {
    const file = this.outgoing.get(index);
    if (!file) return false;
    if (user !== this.owner) return true;
    if (status !== Status.SUCCESS) {
      this.finish(file);
      return true;
    }
    file.unacked = Math.max(0, file.unacked - 1);
    void this.send(file);
    return true;
  }

  /** Reads ahead and sends as much as the page may still get. */
  private async send(file: Outgoing): Promise<void> {
    if (file.busy) return;
    file.busy = true;
    while (!file.closed && this.owner && file.unacked < WINDOW) {
      if (file.buffered.length === 0) {
        const length = Math.min(READ_AHEAD, file.size - file.offset);
        const next = length > 0 ? await file.read(file.offset, length) : null;
        if (file.closed || !this.owner) break;
        // A short file ends early, and the page sees the missing bytes.
        if (!next?.length) {
          this.out.to(this.owner, encode("end", file.stream));
          this.finish(file);
          break;
        }
        file.buffered = next.subarray(0, length);
        file.offset += file.buffered.length;
      }
      let data = "";
      while (file.buffered.length > 0 && file.unacked < WINDOW) {
        const blob = file.buffered.subarray(0, BLOB_SIZE);
        file.buffered = file.buffered.subarray(blob.length);
        file.unacked += 1;
        data += encode("blob", file.stream, blob.toString("base64"));
      }
      this.out.to(this.owner, data);
    }
    file.busy = false;
  }

  private finish(file: Outgoing): void {
    if (file.closed) return;
    file.closed = true;
    this.outgoing.delete(file.stream);
    this.out.closeStream(file.stream);
  }

  // From the page to the session

  localPicture(user: string, png: Buffer): void {
    if (user !== this.owner || !this.limits.pictureIn) return;
    if (!png.subarray(0, 8).equals(PNG_SIGNATURE)) return;
    this.peer.setPicture(png);
  }

  offer(user: string, value: string): void {
    if (user !== this.owner) return;
    let id = "";
    let list: unknown;
    try {
      const offer = JSON.parse(value) as { id?: unknown; files?: unknown };
      id = String(offer.id ?? "").slice(0, 40);
      list = offer.files;
    } catch {
      // Cut off at the size limit, or not an offer.
    }
    const answer = (reason: string) =>
      this.out.to(user, encode(OFFERED_OPCODE, id, reason));
    if (!this.limits.filesIn) {
      answer("disabled");
      return;
    }
    const checked = checkFiles(list);
    if ("refused" in checked) {
      answer(checked.refused);
      return;
    }
    if (!id || checked.files.length === 0) {
      answer("empty");
      return;
    }
    answer(this.peer.setFiles({ id, files: checked.files }) ? "" : "server");
  }

  /** Part of an offered file, from the page. Null when it can't be read. */
  readLocal(
    offer: LocalOffer,
    position: number,
    offset: number,
    length: number,
  ): Promise<Buffer | null> {
    const file = offer.files[position];
    const owner = this.owner;
    if (!file || !owner || !this.limits.filesIn || file.directory) {
      return Promise.resolve(null);
    }
    const wanted = Math.min(
      length,
      READ_LIMIT,
      Math.max(0, (file.size ?? 0) - offset),
    );
    if (wanted === 0) return Promise.resolve(Buffer.alloc(0));
    const id = String(++this.reads);
    return new Promise((resolve) => {
      const timer = setTimeout(() => done(null), PAGE_WAIT_MS);
      timer.unref?.();
      const done = (data: Buffer | null) => {
        clearTimeout(timer);
        this.waiting.delete(id);
        resolve(data?.length === wanted ? data : null);
      };
      this.waiting.set(id, { length: wanted, done });
      this.out.to(
        owner,
        encode(READ_OPCODE, id, offer.id, file.index, offset, wanted),
      );
    });
  }

  /** How much the page may send on this argv stream, 0 when it wasn't asked. */
  expected(user: string, name: string): number {
    if (user !== this.owner) return 0;
    return this.waiting.get(name.slice(DATA_ARGUMENT.length))?.length ?? 0;
  }

  answered(user: string, name: string, data: Buffer): void {
    if (user !== this.owner) return;
    this.waiting.get(name.slice(DATA_ARGUMENT.length))?.done(data);
  }
}
