import type { ZmodemController, ZmodemState } from "../zmodem-transfer";

interface Io {
  send: (message: { type: string; data?: string }) => void;
  write: (bytes: Uint8Array) => void;
  waiting: () => number;
}

/**
 * rz and sz for one terminal. The code loads on the first "zdata" frame;
 * frames that arrive while it loads wait in order.
 */
export class ZmodemLink {
  private controller: ZmodemController | null = null;
  private loading: Promise<void> | null = null;
  private io: Io | null = null;
  private queue: string[] = [];
  private disposed = false;

  constructor(private readonly onState: (state: ZmodemState) => void) {}

  /** A new socket: start fresh. */
  attach(ws: WebSocket, write: (bytes: Uint8Array) => void): void {
    this.queue = [];
    this.io = {
      send: (message) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
      },
      write,
      waiting: () => ws.bufferedAmount,
    };
    this.controller?.attach(this.io);
  }

  feed(data: string): void {
    if (this.controller) {
      this.controller.feed(data);
      return;
    }
    this.queue.push(data);
    this.loading ??= import("../zmodem-transfer").then(
      ({ ZmodemController }) => {
        if (this.disposed) return;
        this.controller = new ZmodemController(this.onState);
        if (this.io) this.controller.attach(this.io);
        for (const chunk of this.queue.splice(0)) this.controller.feed(chunk);
      },
    );
  }

  sendFiles(files: File[]): void {
    this.controller?.sendFiles(files);
  }

  abort(): void {
    this.controller?.abort();
  }

  dispose(): void {
    this.disposed = true;
    this.controller?.dispose();
    this.controller = null;
  }
}
