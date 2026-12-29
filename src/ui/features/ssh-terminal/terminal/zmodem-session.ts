/**
 * One ZMODEM transfer: the browser's side of sz (receive) and rz (send).
 *
 * Based on zmodem.js, Copyright 2017 Gasper Software Consulting, licensed
 * under the Apache License, Version 2.0. You may obtain a copy at
 * http://www.apache.org/licenses/LICENSE-2.0. It is distributed on an "AS IS"
 * basis, without warranties or conditions of any kind.
 *
 * Changed by Termix: rewritten in TypeScript with only the parts we use, and
 * a limit on every size.
 */
import {
  binaryHeader,
  CANCEL,
  dataPacket,
  FrameReader,
  hexHeader,
  packPosition,
  readPosition,
  ZEnd,
  ZFrame,
  ZmodemCancelled,
  ZmodemError,
  type ZHeader,
} from "./zmodem-frames";

/** Biggest file a host can put in the browser. */
export const MAX_DOWNLOAD = 2 * 1024 ** 3;
/** Text a host can print in the middle of a transfer before we give up. */
export const MAX_STRAY_TEXT = 64 * 1024;
/** Positions are 32 bits wide. */
const MAX_UPLOAD = 0xffffffff;
const MAX_NAME = 200;
const MAX_RESENDS = 10;
const PACKET = 8192;
const READ_STEP = 256 * 1024;
/** Received bytes move out of the page's own memory in pieces this big. */
const BLOB_STEP = 4 * 1024 * 1024;
const KEEP_ALIVE_MS = 5000;
const GOODBYE_MS = 5000;

const FULL_DUPLEX = 0x01;
const OVERLAP_IO = 0x02;
const CRC32 = 0x20;
const ESCAPE_CONTROL = 0x40;
const ESCAPE_HIGH = 0x80;

export interface SessionIo {
  send: (bytes: Uint8Array) => void;
  write: (bytes: Uint8Array) => void;
  onEnd: () => void;
  /** Waits until the connection has room for more. */
  ready?: () => Promise<void>;
}

abstract class Session {
  protected readonly reader: FrameReader;
  private strayBytes = 0;
  ended = false;

  constructor(protected readonly io: SessionIo) {
    this.reader = new FrameReader({
      header: (header) => {
        if (header.type === ZFrame.ABORT || header.type === ZFrame.FERR) {
          throw new ZmodemError("The host could not go on");
        }
        this.onHeader(header);
      },
      packet: (payload, end) => this.onPacket(payload, end),
      text: (bytes) => {
        this.strayBytes += bytes.length;
        if (this.strayBytes > MAX_STRAY_TEXT) {
          throw new ZmodemError("The host left the transfer");
        }
        io.write(bytes);
      },
    });
  }

  protected abstract onHeader(header: ZHeader): void;
  protected abstract onPacket(payload: Uint8Array, end: number): void;

  consume(bytes: Uint8Array): void {
    if (this.ended) return;
    try {
      const read = this.reader.read(bytes);
      if (read < bytes.length) this.afterStop(bytes.subarray(read));
    } catch (error) {
      if (!(error instanceof ZmodemCancelled)) throw error;
      if (error.rest.length > 0) this.io.write(error.rest);
      this.end();
    }
  }

  /** Bytes that came after the reader was stopped. */
  protected afterStop(rest: Uint8Array): void {
    this.io.write(rest);
  }

  /** Stops the transfer and tells the host. */
  abort(): void {
    if (this.ended) return;
    this.io.send(CANCEL);
    this.end();
  }

  /** Ends without telling anyone, for when the connection is gone. */
  drop(): void {
    this.ended = true;
    this.reader.stop();
    this.cleanUp();
  }

  protected end(): void {
    if (this.ended) return;
    this.drop();
    this.io.onEnd();
  }

  protected abstract cleanUp(): void;
}

/** A name that is safe to show and to save, whatever the host sent. */
export function safeFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? "";
  const clean = base
    // Control characters, and marks that flip the reading direction.
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "")
    .trim();
  const short = Array.from(clean).slice(0, MAX_NAME).join("");
  return /^\.*$/.test(short) ? "download" : short;
}

function readOffer(payload: Uint8Array): { name: string; size: number } {
  const nul = payload.indexOf(0);
  const nameEnd = nul < 0 ? payload.length : nul;
  const decoder = new TextDecoder();
  // A name can't be long enough to need more than this many bytes.
  const name = decoder.decode(payload.subarray(0, Math.min(nameEnd, 4096)));
  const facts = decoder.decode(payload.subarray(nameEnd + 1, nameEnd + 200));
  const size = Number(/^\d{1,15}(?= |\0|$)/.exec(facts)?.[0] ?? 0);
  return { name: safeFileName(name), size };
}

export interface ReceiveEvents {
  progress: (name: string, done: number, total: number) => void;
  file: (content: Blob, name: string) => void;
}

/** The host runs sz. */
export class ReceiveSession extends Session {
  private step: "between" | "offer" | "data" | "goodbye" = "between";
  private name = "";
  private total = 0;
  private position = 0;
  private stored: Blob[] = [];
  private fresh: Uint8Array<ArrayBuffer>[] = [];
  private freshSize = 0;
  private goodbyes = 0;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(
    io: SessionIo,
    private readonly events: ReceiveEvents,
  ) {
    super(io);
    this.askForFile();
  }

  private askForFile(): void {
    this.step = "between";
    const flags = FULL_DUPLEX | OVERLAP_IO | CRC32;
    this.io.send(hexHeader(ZFrame.RINIT, Uint8Array.of(0, 0, 0, flags)));
  }

  protected onHeader(header: ZHeader): void {
    const { type } = header;
    if (this.step === "between") {
      // sz asks again when the first answer took too long.
      if (type === ZFrame.RQINIT) return this.askForFile();
      if (type === ZFrame.SINIT) return;
      if (type === ZFrame.FILE) {
        this.step = "offer";
        return;
      }
      if (type === ZFrame.FIN) return this.sayGoodbye();
    }
    if (this.step === "data") {
      // sz offers the file again when our answer took too long.
      if (type === ZFrame.FILE && this.position === 0) {
        this.step = "offer";
        return;
      }
      if (type === ZFrame.DATA) return this.expectPosition(header);
      if (type === ZFrame.EOF) {
        this.expectPosition(header);
        this.finishFile();
        return this.askForFile();
      }
    }
    throw new ZmodemError(`Unexpected ZMODEM header ${type}`);
  }

  private expectPosition(header: ZHeader): void {
    if (readPosition(header) !== this.position) {
      throw new ZmodemError("Part of the file is missing");
    }
  }

  protected onPacket(payload: Uint8Array, end: number): void {
    if (this.step === "between") {
      this.io.send(hexHeader(ZFrame.ACK));
      return;
    }
    if (this.step === "offer") {
      ({ name: this.name, size: this.total } = readOffer(payload));
      if (this.total > MAX_DOWNLOAD) {
        throw new ZmodemError("The file is too big for the browser");
      }
      this.position = 0;
      this.step = "data";
      this.events.progress(this.name, 0, this.total);
      this.io.send(hexHeader(ZFrame.RPOS, packPosition(0)));
      return;
    }
    this.keep(payload);
    this.events.progress(this.name, this.position, this.total);
    if (end === ZEnd.MORE_ACK || end === ZEnd.LAST_ACK) {
      this.io.send(hexHeader(ZFrame.ACK, packPosition(this.position)));
    }
  }

  private keep(payload: Uint8Array): void {
    this.position += payload.length;
    if (this.position > MAX_DOWNLOAD) {
      throw new ZmodemError("The file is too big for the browser");
    }
    this.fresh.push(new Uint8Array(payload));
    this.freshSize += payload.length;
    if (this.freshSize >= BLOB_STEP) this.store();
  }

  private store(): void {
    this.stored.push(new Blob(this.fresh));
    this.fresh = [];
    this.freshSize = 0;
  }

  private finishFile(): void {
    this.store();
    const content = new Blob(this.stored);
    this.stored = [];
    this.events.file(content, this.name);
  }

  private sayGoodbye(): void {
    this.step = "goodbye";
    this.reader.stop();
    this.io.send(hexHeader(ZFrame.FIN));
    this.timer = setTimeout(() => this.end(), GOODBYE_MS);
  }

  /** sz ends with "OO". What follows is the shell again. */
  protected override afterStop(rest: Uint8Array): void {
    let at = 0;
    // The line end of the last header.
    while (this.goodbyes === 0 && /[\r\n\x11]/.test(plainChar(rest[at]))) at++;
    while (at < rest.length && this.goodbyes < 2 && rest[at] === 0x4f) {
      at++;
      this.goodbyes++;
    }
    if (at === rest.length && this.goodbyes < 2) return;
    if (at < rest.length) this.io.write(rest.slice(at));
    this.end();
  }

  override consume(bytes: Uint8Array): void {
    if (this.step === "goodbye" && !this.ended) this.afterStop(bytes);
    else super.consume(bytes);
  }

  protected override cleanUp(): void {
    clearTimeout(this.timer);
    this.fresh = [];
    this.stored = [];
  }
}

const plainChar = (byte: number | undefined) =>
  byte === undefined ? "" : String.fromCharCode(byte & 0x7f);

interface Waiting {
  types: number[];
  resolve: (header: ZHeader) => void;
  reject: (error: Error) => void;
}

/** The host runs rz. */
export class SendSession extends Session {
  private waiting: Waiting | null = null;
  /** rz knows that we escape control bytes. */
  private agreed = false;
  /** rz asked for the file again from another position. */
  private resend: ZHeader | null = null;
  private skipped = false;
  private keepAlive: ReturnType<typeof setInterval>;

  constructor(io: SessionIo, first: ZHeader) {
    super(io);
    this.checkReceiver(first);
    // rz gives up when it hears nothing while the user picks files.
    this.keepAlive = setInterval(() => this.greet(), KEEP_ALIVE_MS);
  }

  private checkReceiver({ value }: ZHeader): void {
    const flags = value[3];
    const wanted = FULL_DUPLEX | OVERLAP_IO;
    if (
      value[0] ||
      value[1] ||
      (flags & wanted) !== wanted ||
      flags & ESCAPE_HIGH
    ) {
      throw new ZmodemError("The host's rz can't take a stream");
    }
    if (flags & ESCAPE_CONTROL) this.agreed = true;
  }

  private greet(): void {
    this.io.send(
      hexHeader(ZFrame.SINIT, Uint8Array.of(0, 0, 0, ESCAPE_CONTROL)),
    );
    this.io.send(dataPacket(Uint8Array.of(0), ZEnd.LAST_ACK));
  }

  private answer(...types: number[]): Promise<ZHeader> {
    return new Promise((resolve, reject) => {
      this.waiting = { types, resolve, reject };
    });
  }

  protected onHeader(header: ZHeader): void {
    const { type } = header;
    if (type === ZFrame.ACK) this.agreed = true;
    if (this.waiting?.types.includes(type)) {
      const { resolve } = this.waiting;
      this.waiting = null;
      resolve(header);
      return;
    }
    if (type === ZFrame.RPOS) this.resend = header;
    else if (type === ZFrame.SKIP) this.skipped = true;
    // rz repeats itself while it waits. Anything else is a mistake.
    else if (type !== ZFrame.ACK && type !== ZFrame.RINIT) {
      throw new ZmodemError(`Unexpected ZMODEM header ${type}`);
    }
  }

  protected onPacket(): void {
    throw new ZmodemError("rz sent file data");
  }

  async sendFiles(
    files: File[],
    onProgress: (file: File, done: number) => void,
  ): Promise<void> {
    clearInterval(this.keepAlive);
    if (!this.agreed) {
      const answer = this.answer(ZFrame.ACK);
      this.greet();
      await answer;
    }
    let bytesLeft = files.reduce((sum, file) => sum + file.size, 0);
    for (const [index, file] of files.entries()) {
      await this.sendFile(file, files.length - index, bytesLeft, onProgress);
      bytesLeft -= file.size;
    }
  }

  private async sendFile(
    file: File,
    filesLeft: number,
    bytesLeft: number,
    onProgress: (file: File, done: number) => void,
  ): Promise<void> {
    if (file.size > MAX_UPLOAD) {
      throw new ZmodemError("ZMODEM can't send a file over 4 GB");
    }
    const seconds = Math.floor(file.lastModified / 1000).toString(8);
    const facts = `${file.size} ${seconds} 0 0 ${filesLeft} ${bytesLeft}`;
    const offer = new TextEncoder().encode(`${file.name}\0${facts}`);
    this.skipped = false;
    let answer = this.answer(ZFrame.RPOS, ZFrame.SKIP);
    this.io.send(binaryHeader(ZFrame.FILE));
    this.io.send(dataPacket(offer, ZEnd.LAST_ACK));

    for (let sends = 0; sends <= MAX_RESENDS; sends++) {
      const header = await answer;
      if (header.type !== ZFrame.RPOS) return;
      this.resend = null;
      await this.sendData(file, readPosition(header), (done) =>
        onProgress(file, done),
      );
      if (this.skipped) return;
      if (this.resend) {
        answer = Promise.resolve(this.resend);
        continue;
      }
      answer = this.answer(ZFrame.RINIT, ZFrame.RPOS, ZFrame.SKIP);
      this.io.send(hexHeader(ZFrame.EOF, packPosition(file.size)));
    }
    throw new ZmodemError("The host asked for the same file too often");
  }

  private async sendData(
    file: File,
    from: number,
    onProgress: (done: number) => void,
  ): Promise<void> {
    if (from > file.size) throw new ZmodemError("The host asked past the end");
    this.io.send(binaryHeader(ZFrame.DATA, packPosition(from)));
    for (let at = from; at < file.size; at += READ_STEP) {
      const piece = new Uint8Array(
        await file.slice(at, at + READ_STEP).arrayBuffer(),
      );
      await this.io.ready?.();
      if (this.ended) throw new ZmodemError("The transfer is over");
      if (this.resend || this.skipped) break;
      for (let start = 0; start < piece.length; start += PACKET) {
        const packet = piece.subarray(start, start + PACKET);
        this.io.send(dataPacket(packet, ZEnd.MORE));
      }
      onProgress(at + piece.length);
    }
    this.io.send(dataPacket(new Uint8Array(0), ZEnd.LAST));
  }

  /** Says goodbye to rz. */
  async close(): Promise<void> {
    clearInterval(this.keepAlive);
    const answer = this.answer(ZFrame.FIN);
    this.io.send(hexHeader(ZFrame.FIN));
    await answer;
    this.io.send(new TextEncoder().encode("OO"));
    this.end();
  }

  protected override cleanUp(): void {
    clearInterval(this.keepAlive);
    this.waiting?.reject(new ZmodemError("The transfer is over"));
    this.waiting = null;
  }
}
