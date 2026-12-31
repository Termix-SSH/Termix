import type { RdpClient as WasmRdpClient } from "../../wasm/engine.js";
import {
  READ_LIMIT,
  type ClipboardPeer,
  type LocalOffer,
} from "../clipboard-transfers.js";
import type { RemoteHost } from "../remote.js";

/** The server wants part of an offered file, or its size. */
export interface ClipboardRequest {
  k: "clipRequest";
  id: number;
  index: number;
  size: boolean;
  offset: number;
  length: number;
  lock?: number;
}

export type ClipboardEvent =
  | { k: "clipGone" }
  | { k: "clipPicture"; png: Uint8Array }
  | { k: "clipFiles"; files: unknown[]; lock?: number }
  | { k: "clipData"; id: number; data?: Uint8Array }
  | ClipboardRequest
  | { k: "clipLock"; id: number }
  | { k: "clipUnlock"; id: number };

const READ_WAIT_MS = 30_000;
/** Reads of offered files at once, more are refused. */
const MAX_REQUESTS = 16;
const MAX_LOCKS = 32;

type Local =
  | { kind: "text"; text: string }
  | { kind: "picture"; png: Buffer }
  | { kind: "files"; offer: LocalOffer };

/** The clipboard channel of an RDP session, kept over reconnects. */
export class RdpClipboard implements ClipboardPeer {
  private pictures = false;
  private files = false;
  private local: Local | null = null;
  private readonly locks = new Map<number, LocalOffer>();
  private requests = 0;
  private reads = 0;
  private readonly waiting = new Map<number, (data: Buffer | null) => void>();
  private connection = 0;

  constructor(
    private readonly rdp: () => WasmRdpClient | null,
    private readonly pump: () => void,
    /** Keys wait a moment, so a paste gets what was just offered. */
    private readonly holdKeys: () => void,
    private readonly host: Pick<RemoteHost, "transfers">,
  ) {}

  connected(): void {
    this.rdp()?.clipboard_wants(this.pictures, this.files);
    // Text was offered again before too, once the channel opens.
    this.offerLocal();
  }

  /** The connection is gone, and what it was asked with it. */
  reset(): void {
    this.connection += 1;
    this.requests = 0;
    this.locks.clear();
    for (const done of [...this.waiting.values()]) done(null);
    this.host.transfers?.remoteGone();
  }

  wants(pictures: boolean, files: boolean): void {
    this.pictures = pictures;
    this.files = files;
    this.rdp()?.clipboard_wants(pictures, files);
  }

  setText(text: string): void {
    this.offer({ kind: "text", text });
  }

  setPicture(png: Buffer): void {
    this.offer({ kind: "picture", png });
  }

  setFiles(offer: LocalOffer): boolean {
    return this.offer({ kind: "files", offer });
  }

  private offer(local: Local): boolean {
    this.local = local;
    const taken = this.offerLocal();
    this.pump();
    this.holdKeys();
    return taken;
  }

  private offerLocal(): boolean {
    const rdp = this.rdp();
    const local = this.local;
    if (!rdp || !local) return false;
    if (local.kind === "text") rdp.clipboard_set(local.text);
    else if (local.kind === "picture") rdp.clipboard_set_picture(local.png);
    else {
      return rdp.clipboard_set_files(
        JSON.stringify(
          local.offer.files.map(({ path, size, modified, directory }) => ({
            path,
            size: size ?? 0,
            modified,
            directory,
          })),
        ),
      );
    }
    return true;
  }

  read(
    index: number,
    offset: number,
    length: number,
    lock: number | undefined,
  ): Promise<Buffer | null> {
    const rdp = this.rdp();
    if (!rdp) return Promise.resolve(null);
    this.reads = (this.reads % 0x7fffffff) + 1;
    const id = this.reads;
    return new Promise((resolve) => {
      const timer = setTimeout(() => done(null), READ_WAIT_MS);
      timer.unref?.();
      const done = (data: Buffer | null) => {
        clearTimeout(timer);
        this.waiting.delete(id);
        resolve(data);
      };
      this.waiting.set(id, done);
      rdp.clipboard_read(id, index, offset, length, lock);
      this.pump();
    });
  }

  handle(event: ClipboardEvent): void {
    const { transfers } = this.host;
    switch (event.k) {
      case "clipGone":
        transfers?.remoteGone();
        break;
      case "clipPicture":
        transfers?.remotePicture(Buffer.from(event.png));
        break;
      case "clipFiles":
        transfers?.remoteFiles(event.files, event.lock);
        break;
      case "clipData":
        this.waiting.get(event.id)?.(
          event.data ? Buffer.from(event.data) : null,
        );
        break;
      case "clipRequest":
        void this.answer(event);
        break;
      case "clipLock":
        if (this.local?.kind === "files" && this.locks.size < MAX_LOCKS) {
          this.locks.set(event.id, this.local.offer);
        }
        break;
      case "clipUnlock":
        this.locks.delete(event.id);
        break;
    }
  }

  private async answer(event: ClipboardRequest): Promise<void> {
    const offer =
      (event.lock !== undefined ? this.locks.get(event.lock) : undefined) ??
      (this.local?.kind === "files" ? this.local.offer : null);
    const connection = this.connection;
    let data: Buffer | null = null;
    if (offer && event.size) {
      data = Buffer.alloc(8);
      data.writeBigUInt64LE(BigInt(offer.files[event.index]?.size ?? 0));
    } else if (offer && this.requests < MAX_REQUESTS) {
      this.requests += 1;
      data =
        (await this.host.transfers?.readLocal(
          offer,
          event.index,
          event.offset,
          Math.min(event.length, READ_LIMIT),
        )) ?? null;
      if (connection !== this.connection) return;
      this.requests -= 1;
    }
    this.rdp()?.clipboard_answer(event.id, data ?? undefined);
    this.pump();
  }
}
