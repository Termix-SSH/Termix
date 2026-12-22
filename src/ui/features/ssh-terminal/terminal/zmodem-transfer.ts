import { saveFile } from "@/lib/save-file";
import { CANCEL, detectStart, ZFrame } from "./zmodem-frames";
import { ReceiveSession, SendSession } from "./zmodem-session";

export type ZmodemState =
  | { phase: "idle" }
  /** The host ran rz and waits for files from the browser. */
  | { phase: "choose" }
  | {
      phase: "sending" | "receiving";
      name: string;
      done: number;
      total: number;
    };

interface ZmodemIo {
  /** Sends a socket message ({type: "zinput" | "zend", ...}). */
  send: (message: { type: string; data?: string }) => void;
  /** Writes bytes that are not part of a transfer to the terminal. */
  write: (bytes: Uint8Array) => void;
  /** Bytes the socket still has to send. */
  waiting?: () => number;
}

/** An upload waits while the socket holds more than this. */
const MAX_WAITING = 4 * 1024 * 1024;

export function bytesToBase64(bytes: ArrayLike<number>): string {
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(
      ...Array.prototype.slice.call(bytes, i, i + step),
    );
  }
  return btoa(binary);
}

export function base64ToBytes(data: string): Uint8Array {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

const QUIET_MS = 300;
const MAX_DRAIN_MS = 10_000;
const TAIL_SIZE = 1024;

/** The readable end of leftover file bytes: the prompt after the junk. */
function readableTail(bytes: Uint8Array): Uint8Array {
  const plain = (byte: number) =>
    (byte >= 0x20 && byte < 0x7f) ||
    [0x07, 0x09, 0x0a, 0x0d, 0x1b].includes(byte);
  let start = bytes.length;
  while (start > 0 && plain(bytes[start - 1])) start--;
  return bytes.slice(start);
}

/**
 * Swallows the file bytes that were already on their way when a download was
 * cancelled, until the host is quiet.
 */
class Drain {
  private tail = new Uint8Array(0);
  private quiet?: ReturnType<typeof setTimeout>;
  private readonly limit: ReturnType<typeof setTimeout>;

  constructor(private readonly done: (tail: Uint8Array) => void) {
    this.limit = setTimeout(() => this.finish(), MAX_DRAIN_MS);
    this.wait();
  }

  take(bytes: Uint8Array): void {
    const both = new Uint8Array(this.tail.length + bytes.length);
    both.set(this.tail);
    both.set(bytes, this.tail.length);
    this.tail = both.slice(-TAIL_SIZE);
    this.wait();
  }

  stop(): void {
    clearTimeout(this.quiet);
    clearTimeout(this.limit);
  }

  private wait(): void {
    clearTimeout(this.quiet);
    this.quiet = setTimeout(() => this.finish(), QUIET_MS);
  }

  private finish(): void {
    this.stop();
    this.done(readableTail(this.tail));
  }
}

/**
 * Runs rz and sz transfers for one terminal. The server sends "zdata" while
 * the shell talks ZMODEM; this answers with "zinput" and says "zend" once the
 * transfer is over, or when the bytes turned out not to be ZMODEM.
 */
export class ZmodemController {
  private io: ZmodemIo | null = null;
  private session: ReceiveSession | SendSession | null = null;
  /** The start of a header that came in pieces. */
  private held = new Uint8Array(0);
  private drain: Drain | null = null;

  constructor(private readonly onState: (state: ZmodemState) => void) {}

  /** Starts fresh on a new socket. */
  attach(io: ZmodemIo): void {
    this.reset();
    this.io = io;
  }

  /** Bytes from a "zdata" frame. */
  feed(data: string): void {
    const { io } = this;
    if (!io) return;
    try {
      const bytes = base64ToBytes(data);
      if (this.drain) this.drain.take(bytes);
      else if (this.session) this.session.consume(bytes);
      else this.detect(io, bytes);
    } catch {
      this.abort();
    }
  }

  /** Sends the picked files to the host's rz. */
  sendFiles(files: File[]): void {
    const session = this.session;
    if (!(session instanceof SendSession)) return;
    if (files.length === 0) {
      this.closeSend(session);
      return;
    }
    const total = files.reduce((sum, file) => sum + file.size, 0);
    const show = (name: string, done: number) => {
      if (this.session !== session) return;
      this.onState({ phase: "sending", name, done, total });
    };
    let before = 0;
    let current = files[0];
    show(current.name, 0);
    void session
      .sendFiles(files, (file, done) => {
        if (file !== current) before += current.size;
        current = file;
        show(file.name, before + done);
      })
      .then(() => this.closeSend(session))
      .catch(() => session.abort());
  }

  /** Stops the transfer and tells the host. */
  abort(): void {
    const { io, session } = this;
    if (io && session instanceof ReceiveSession) {
      this.drain = new Drain((tail) => {
        this.drain = null;
        if (tail.length > 0) io.write(tail);
        io.send({ type: "zend" });
      });
    }
    if (session) session.abort();
    else this.finish(false);
  }

  dispose(): void {
    this.reset();
    this.io = null;
  }

  private closeSend(session: SendSession): void {
    // rz answers the close; give up waiting after a few seconds.
    const timer = setTimeout(() => session.abort(), 5000);
    void session
      .close()
      .catch(() => undefined)
      .finally(() => clearTimeout(timer));
  }

  private detect(io: ZmodemIo, fresh: Uint8Array): void {
    const bytes = new Uint8Array(this.held.length + fresh.length);
    bytes.set(this.held);
    bytes.set(fresh, this.held.length);
    this.held = new Uint8Array(0);

    const found = detectStart(bytes);
    if (found.kind === "partial") {
      this.held = bytes;
      return;
    }
    if (found.kind === "text") {
      // Output that only looked like ZMODEM goes back to being text.
      io.write(bytes);
      io.send({ type: "zend" });
      return;
    }
    if (found.before.length > 0) io.write(found.before);
    this.start(io, found.header);
  }

  private start(io: ZmodemIo, header: { type: number; value: Uint8Array }) {
    const sessionIo = {
      send: (bytes: Uint8Array) =>
        io.send({ type: "zinput", data: bytesToBase64(bytes) }),
      write: io.write,
      onEnd: () => this.finish(true),
      ready: async () => {
        while ((io.waiting?.() ?? 0) > MAX_WAITING && this.io === io) {
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      },
    };
    if (header.type === ZFrame.RINIT) {
      try {
        this.session = new SendSession(sessionIo, header);
      } catch {
        // This rz can't take what we send.
        sessionIo.send(CANCEL);
        this.finish(true);
        return;
      }
      this.onState({ phase: "choose" });
      return;
    }
    this.session = new ReceiveSession(sessionIo, {
      progress: (name, done, total) =>
        this.onState({ phase: "receiving", name, done, total }),
      file: (content, name) => saveFile(name, content),
    });
  }

  private finish(wasActive: boolean): void {
    this.session = null;
    this.held = new Uint8Array(0);
    this.onState({ phase: "idle" });
    if (wasActive && !this.drain) this.io?.send({ type: "zend" });
  }

  /** Drops the transfer without a word, since the socket is gone. */
  private reset(): void {
    this.session?.drop();
    this.drain?.stop();
    this.drain = null;
    this.session = null;
    this.held = new Uint8Array(0);
    this.onState({ phase: "idle" });
  }
}
