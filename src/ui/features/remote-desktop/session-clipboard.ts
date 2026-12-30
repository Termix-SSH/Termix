/**
 * Pictures and files between this computer's clipboard and the session's.
 * The engine decides what is allowed, see its clipboard-transfers.ts, where
 * the names below come from too.
 */
import Guacamole from "guacamole-common-js";
import type { LocalFile } from "./local-paste.ts";

/** Tells the owner's page what the session can do. */
export const SESSION_OPCODE = "termix-session";
/** Tells the session this page knows all of the above. */
export const PAGE_ARGUMENT = "termix-page";
const FILES_OPCODE = "termix-clipboard-files";
const OFFERED_OPCODE = "termix-clipboard-offered";
const READ_OPCODE = "termix-clipboard-read";
const OFFER_ARGUMENT = "termix-clipboard-offer";
const DATA_ARGUMENT = "termix-clipboard-data:";
const FILESYSTEM_NAME = "termix:clipboard";

const PICTURE_LIMIT = 32 * 1024 * 1024;
const KEPT_OFFERS = 4;
const OFFER_WAIT_MS = 5000;
const READ_WAIT_MS = 60_000;
/** Read bytes move into a Blob in steps, so the browser can put them away. */
const PART = 4 * 1024 * 1024;

export interface ClipboardAllowed {
  pictureOut: boolean;
  filesOut: boolean;
  pictureIn: boolean;
  filesIn: boolean;
}

export interface SessionOptions {
  /** Monitors the session may have, one when it can't have more. */
  monitors: number;
  /** Null when the session only takes text. */
  clipboard: ClipboardAllowed | null;
}

export function readSessionOptions(text: string): SessionOptions | null {
  try {
    const { monitors, clipboard } = JSON.parse(text) as SessionOptions;
    return { monitors: Number(monitors) || 1, clipboard: clipboard ?? null };
  } catch {
    return null;
  }
}

export interface CopiedFile {
  path: string;
  /** Null when the session did not say. */
  size: number | null;
  modified: number;
  directory: boolean;
}

/** Files that were copied in the session and can be read now. */
export interface CopiedFiles {
  id: string;
  files: CopiedFile[];
}

export type OfferResult =
  "" | "disabled" | "count" | "size" | "empty" | "server" | "timeout";

interface Events {
  /** Null when something else was copied. */
  onFiles: (copied: CopiedFiles | null) => void;
  /** The copied files are over a limit. */
  onRefused: (reason: string) => void;
  onPicture: (png: Blob) => void;
}

const bytesOf = (data: string) =>
  Uint8Array.from(atob(data), (character) => character.charCodeAt(0));

function sendBytes(stream: Guacamole.OutputStream, data: ArrayBuffer) {
  const writer = new Guacamole.ArrayBufferWriter(stream);
  if (data.byteLength > 0) writer.sendData(data);
  writer.sendEnd();
}

export class SessionClipboard {
  private object: Guacamole.Object | null = null;
  private readonly offers = new Map<string, LocalFile[]>();
  private readonly answers = new Map<string, (result: OfferResult) => void>();
  private readonly reads = new Set<AbortController>();
  private nextOffer = 0;
  private closed = false;

  constructor(
    private readonly client: Guacamole.Client,
    readonly allowed: ClipboardAllowed,
    private readonly events: Events,
  ) {}

  /** Whether the instruction was one of these. */
  instruction(opcode: string, args: string[]): boolean {
    switch (opcode) {
      case FILES_OPCODE:
        this.listed(args);
        return true;
      case OFFERED_OPCODE:
        this.answers.get(args[0])?.((args[1] ?? "") as OfferResult);
        return true;
      case READ_OPCODE:
        void this.answer(args);
        return true;
      default:
        return false;
    }
  }

  /** Whether the object holds the copied files. Any other is the drive. */
  filesystem(object: Guacamole.Object, name: string): boolean {
    if (name !== FILESYSTEM_NAME) return false;
    this.object = object;
    return true;
  }

  private listed([id, list, refused]: string[]): void {
    if (refused) this.events.onRefused(refused);
    let files: CopiedFile[] = [];
    try {
      files = JSON.parse(list) as CopiedFile[];
    } catch {
      // Nothing to show.
    }
    this.events.onFiles(id && files.length > 0 ? { id, files } : null);
  }

  /** A picture copied in the session. False when the stream is another kind. */
  picture(stream: Guacamole.InputStream, mimetype: string): boolean {
    if (mimetype !== "image/png") return false;
    void collect(stream, null, () => {})
      .then((png) => this.events.onPicture(png.slice(0, png.size, mimetype)))
      .catch(() => {});
    return true;
  }

  /** Puts a PNG on the session's clipboard. False when it is too large. */
  async sendPicture(png: Blob): Promise<boolean> {
    if (png.size > PICTURE_LIMIT) return false;
    const data = await png.arrayBuffer();
    if (!this.closed) {
      sendBytes(this.client.createClipboardStream("image/png"), data);
    }
    return true;
  }

  /**
   * Puts files on the session's clipboard. Only their names go now, the
   * session reads them when someone pastes there.
   */
  offer(files: LocalFile[]): Promise<OfferResult> {
    this.nextOffer += 1;
    const id = `offer-${this.nextOffer}`;
    this.offers.set(id, files);
    // The session may still read an older one.
    for (const old of [...this.offers.keys()].slice(0, -KEPT_OFFERS)) {
      this.offers.delete(old);
    }
    return new Promise((resolve) => {
      const done = (result: OfferResult) => {
        clearTimeout(timer);
        this.answers.delete(id);
        resolve(result);
      };
      const timer = setTimeout(() => done("timeout"), OFFER_WAIT_MS);
      this.answers.set(id, done);
      const writer = new Guacamole.StringWriter(
        this.client.createArgumentValueStream(
          "application/json",
          OFFER_ARGUMENT,
        ),
      );
      writer.sendText(
        JSON.stringify({
          id,
          files: files.map(({ path, file }) => ({
            path,
            size: file?.size ?? 0,
            modified: file?.lastModified ?? 0,
            directory: !file,
          })),
        }),
      );
      writer.sendEnd();
    });
  }

  /** The session reads part of an offered file. Nothing means it failed. */
  private async answer([request, id, index, offset, length]: string[]) {
    const file = this.offers.get(id)?.[Number(index)]?.file;
    let data = new ArrayBuffer(0);
    try {
      if (file) {
        data = await file
          .slice(Number(offset), Number(offset) + Number(length))
          .arrayBuffer();
      }
    } catch {
      // Moved or deleted since.
    }
    if (this.closed) return;
    sendBytes(
      this.client.createArgumentValueStream(
        "application/octet-stream",
        `${DATA_ARGUMENT}${request}`,
      ),
      data,
    );
  }

  /** Reads a copied file, by its place in the list. */
  read(
    copied: CopiedFiles,
    position: number,
    onBytes: (count: number) => void,
    signal: AbortSignal,
  ): Promise<Blob> {
    const { object } = this;
    if (!object || this.closed) {
      return Promise.reject(new Error("The session is closed"));
    }
    // Stopped by the caller, or by the session closing.
    const stop = new AbortController();
    const cancel = () => stop.abort();
    signal.addEventListener("abort", cancel);
    if (signal.aborted) cancel();
    this.reads.add(stop);
    return new Promise<Blob>((resolve, reject) => {
      const fail = (message: string) => {
        clearTimeout(timer);
        reject(new Error(message));
      };
      const stopped = () => fail("Stopped");
      const timer = setTimeout(() => {
        fail("No answer");
        stop.abort();
      }, READ_WAIT_MS);
      stop.signal.addEventListener("abort", stopped);
      object.requestInputStream(
        `${copied.id}/${position}`,
        (stream, mimetype) => {
          clearTimeout(timer);
          stop.signal.removeEventListener("abort", stopped);
          const size = Number(/;size=(\d+)$/.exec(mimetype)?.[1] ?? 0);
          collect(stream, size, onBytes, stop.signal).then(resolve, reject);
        },
      );
      if (stop.signal.aborted) stopped();
    }).finally(() => {
      signal.removeEventListener("abort", cancel);
      this.reads.delete(stop);
    });
  }

  close(): void {
    this.closed = true;
    this.object = null;
    this.offers.clear();
    for (const read of this.reads) read.abort();
    for (const done of [...this.answers.values()]) done("timeout");
    this.events.onFiles(null);
  }
}

/** Everything a stream sends. Fails when it ends before `size`. */
function collect(
  stream: Guacamole.InputStream,
  size: number | null,
  onBytes: (count: number) => void,
  signal?: AbortSignal,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const parts: Blob[] = [];
    let chunks: Uint8Array<ArrayBuffer>[] = [];
    let waiting = 0;
    let total = 0;
    let timer: ReturnType<typeof setTimeout>;
    const flush = () => {
      if (chunks.length > 0) parts.push(new Blob(chunks));
      chunks = [];
      waiting = 0;
    };
    const finish = (error?: Error) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      stream.onblob = null;
      stream.onend = null;
      if (error) {
        reject(error);
        return;
      }
      flush();
      resolve(new Blob(parts));
    };
    const fail = (message: string) => {
      stream.sendAck(message, Guacamole.Status.Code.RESOURCE_CLOSED);
      finish(new Error(message));
    };
    const cancel = () => fail("Stopped");
    const watch = () => {
      clearTimeout(timer);
      timer = setTimeout(() => fail("No answer"), READ_WAIT_MS);
    };
    stream.onblob = (data) => {
      watch();
      const bytes = bytesOf(data);
      chunks.push(bytes);
      waiting += bytes.length;
      total += bytes.length;
      if (waiting >= PART) flush();
      onBytes(bytes.length);
      stream.sendAck("OK", Guacamole.Status.Code.SUCCESS);
    };
    stream.onend = () =>
      finish(
        size !== null && total !== size
          ? new Error("The file ended early")
          : undefined,
      );
    signal?.addEventListener("abort", cancel);
    if (signal?.aborted) cancel();
    else watch();
  });
}
