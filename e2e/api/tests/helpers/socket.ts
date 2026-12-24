import WebSocket from "ws";
import { base } from "./client.ts";

export interface Message {
  type?: string;
  [key: string]: any;
}

const WAIT_MS = 30_000;

/** A socket that keeps what it got, so a test can wait for a message. */
export class Socket {
  readonly messages: Message[] = [];
  readonly frames: Buffer[] = [];
  text = "";
  closed: { code: number; reason: string } | null = null;
  protocol = "";
  private readonly waiting = new Set<() => void>();

  private constructor(readonly ws: WebSocket) {
    ws.on("message", (raw, isBinary) => {
      const bytes = Buffer.isBuffer(raw) ? raw : Buffer.concat(raw as Buffer[]);
      if (isBinary) this.frames.push(bytes);
      else {
        const text = bytes.toString("utf8");
        this.text += text;
        try {
          this.messages.push(JSON.parse(text) as Message);
        } catch {
          // The remote desktop socket does not speak JSON.
        }
      }
      for (const look of this.waiting) look();
    });
    ws.on("close", (code, reason) => {
      this.closed = { code, reason: reason.toString() };
      for (const look of this.waiting) look();
    });
  }

  /** Apps send the session as a subprotocol, like the released ones do. */
  static open(
    path: string,
    token: string | null,
    options: {
      protocols?: string[];
      headers?: Record<string, string>;
      /** Another server than the one under test. */
      at?: string;
    } = {},
  ): Promise<Socket> {
    const protocols =
      options.protocols ?? (token ? [`termix.jwt.${token}`] : []);
    const server = options.at ?? base();
    const ws = new WebSocket(server.replace(/^http/, "ws") + path, protocols, {
      headers: options.headers,
      handshakeTimeout: 15_000,
    });
    const socket = new Socket(ws);
    return new Promise((resolve, reject) => {
      ws.once("open", () => {
        socket.protocol = ws.protocol;
        resolve(socket);
      });
      ws.once("error", reject);
    });
  }

  send(message: object): void {
    this.ws.send(JSON.stringify(message));
  }

  /** Waits until `find` gives something. */
  until<T>(what: string, find: () => T | undefined | null | false): Promise<T> {
    return new Promise((resolve, reject) => {
      const done = () => {
        clearTimeout(timer);
        this.waiting.delete(look);
      };
      const look = () => {
        const found = find();
        if (found) {
          done();
          resolve(found);
        } else if (this.closed) {
          done();
          reject(
            new Error(
              `closed (${this.closed.code} ${this.closed.reason}) before ${what}: ${this.tail()}`,
            ),
          );
        }
      };
      const timer = setTimeout(() => {
        done();
        reject(new Error(`no ${what}: ${this.tail()}`));
      }, WAIT_MS);
      this.waiting.add(look);
      look();
    });
  }

  next(type: string): Promise<Message> {
    return this.until(type, () => this.messages.find((m) => m.type === type));
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.ws.close();
    await Promise.race([
      new Promise((resolve) => this.ws.once("close", resolve)),
      new Promise((resolve) => setTimeout(resolve, 3_000)),
    ]);
  }

  private tail(): string {
    return JSON.stringify(this.messages.slice(-4)).slice(0, 600);
  }
}
