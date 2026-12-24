import { vi } from "vitest";
import type { WebSerialPort } from "@/features/serial/web-serial";

/** A Web Serial port with real streams, so the locking rules are the real ones. */
export function fakeWebPort(usbVendorId?: number, usbProductId?: number) {
  let source: ReadableStreamDefaultController<Uint8Array> | null = null;
  let readable: ReadableStream<Uint8Array> | null = null;
  let writable: WritableStream<Uint8Array> | null = null;
  let mode: "ok" | "fail" | "stall" = "ok";
  let plugged = true;
  let out = "";

  const newReadable = () =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        source = controller;
      },
    });
  const newWritable = () =>
    new WritableStream<Uint8Array>({
      write(chunk, { signal }) {
        if (mode === "fail") throw new Error("write");
        // Browsers let go of a stuck write only when it is aborted.
        if (mode === "stall")
          return new Promise((_done, reject) =>
            signal.addEventListener("abort", () => reject(new Error("abort"))),
          );
        out += new TextDecoder().decode(chunk);
      },
    });

  const port = {
    get readable() {
      return readable;
    },
    get writable() {
      return writable;
    },
    getInfo: () => ({ usbVendorId, usbProductId }),
    open: vi.fn(async (_options: Record<string, unknown>) => {
      if (!plugged) throw new DOMException("gone", "NetworkError");
      readable = newReadable();
      writable = newWritable();
    }),
    close: vi.fn(async () => {
      if (readable?.locked || writable?.locked) throw new TypeError("locked");
      readable = null;
      writable = null;
    }),
    setSignals: vi.fn(async (_signals: { break: boolean }) => {}),

    isOpen: () => readable !== null,
    push: (text: string) => source?.enqueue(new TextEncoder().encode(text)),
    written: () => out,
    /** A framing error: this stream dies and the port has a fresh one. */
    noise() {
      const dead = source;
      readable = newReadable();
      dead?.error(new DOMException("noise", "FramingError"));
    },
    unplug() {
      plugged = false;
      readable = null;
      source?.error(new DOMException("lost", "NetworkError"));
    },
    replug: () => {
      plugged = true;
    },
    failWrites: () => {
      mode = "fail";
    },
    stallWrites: () => {
      mode = "stall";
    },
  };
  return port satisfies WebSerialPort;
}

export function stubWebSerial() {
  const serial = {
    requestPort: vi.fn<() => Promise<WebSerialPort>>(),
    getPorts: vi.fn<() => Promise<WebSerialPort[]>>(async () => []),
  };
  Object.defineProperty(navigator, "serial", {
    configurable: true,
    value: serial,
  });
  return serial;
}

export function unstubWebSerial() {
  Reflect.deleteProperty(navigator, "serial");
}
