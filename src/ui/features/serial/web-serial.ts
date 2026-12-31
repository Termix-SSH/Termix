import type { SerialLineSettings } from "@/types/serial/settings";
import type {
  SerialConnection,
  SerialDevice,
  SerialDeviceEvents,
  SerialFailure,
} from "./device";

const BREAK_MS = 250;

// The parts of the Web Serial API used here; TypeScript does not ship it.
interface PortInfo {
  usbVendorId?: number;
  usbProductId?: number;
}

export interface WebSerialPort {
  readonly readable: ReadableStream<Uint8Array> | null;
  readonly writable: WritableStream<Uint8Array> | null;
  getInfo: () => PortInfo;
  open: (options: Record<string, unknown>) => Promise<void>;
  close: () => Promise<void>;
  setSignals: (signals: { break: boolean }) => Promise<void>;
}

interface WebSerial {
  requestPort: () => Promise<WebSerialPort>;
  getPorts: () => Promise<WebSerialPort[]>;
}

function webSerial(): WebSerial | undefined {
  return (navigator as Navigator & { serial?: WebSerial }).serial;
}

/** Why this browser cannot open serial ports, or null when it can. */
export function webSerialProblem(): "insecure" | "unsupported" | null {
  if (webSerial()) return null;
  return window.isSecureContext ? "unsupported" : "insecure";
}

function errorName(error: unknown): string {
  return (error as { name?: string } | null)?.name ?? "";
}

/**
 * Shows the browser's port picker. Must run from a click. Null when the user
 * closed it without choosing.
 */
export async function pickPort(): Promise<WebSerialPort | null> {
  const serial = webSerial();
  if (!serial) return null;
  try {
    return await serial.requestPort();
  } catch (error) {
    if (errorName(error) === "NotFoundError") return null;
    throw error;
  }
}

function openFailure(error: unknown): SerialFailure {
  const name = errorName(error);
  if (name === "InvalidStateError") return "inUse";
  if (name === "TypeError") return "badSettings";
  return "openFailed";
}

/** The same port after a replug, which the browser hands out as a new one. */
async function findAgain(port: WebSerialPort): Promise<WebSerialPort | null> {
  const known = (await webSerial()?.getPorts()) ?? [];
  if (known.includes(port)) return port;
  const { usbVendorId, usbProductId } = port.getInfo();
  const same = known.filter((entry) => {
    const info = entry.getInfo();
    return (
      usbVendorId !== undefined &&
      info.usbVendorId === usbVendorId &&
      info.usbProductId === usbProductId
    );
  });
  // Two of the same adapter look alike, so the user picks again.
  return same.length === 1 ? same[0] : pickPort();
}

function connect(
  find: () => Promise<WebSerialPort | null>,
  line: SerialLineSettings,
  events: SerialDeviceEvents,
): SerialConnection {
  let port: WebSerialPort | null = null;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  let reading = Promise.resolve();
  let writes = Promise.resolve();
  let closed = false;

  async function readUntilGone(open: WebSerialPort): Promise<void> {
    // Noise on the line (a wrong speed, a rebooting device) ends one stream
    // and the port hands out a new one. A port that is gone has none.
    let last: ReadableStream<Uint8Array> | null = null;
    while (open.readable && open.readable !== last && !closed) {
      last = open.readable;
      reader = last.getReader();
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done || closed) break;
          if (value) events.onData(value);
        }
      } catch {
        // The loop looks at the port again.
      } finally {
        reader.releaseLock();
        reader = null;
      }
    }
  }

  async function shut(): Promise<void> {
    await reader?.cancel().catch(() => {});
    // A device holding flow control back would keep this write forever.
    await writer?.abort().catch(() => {});
    // The port only closes once both have let go of it.
    await Promise.all([reading, writes]);
    await port?.close().catch(() => {});
  }

  void (async () => {
    try {
      const found = await find();
      if (closed) return;
      if (!found) {
        closed = true;
        events.onClose("noPort");
        return;
      }
      await found.open({ ...line });
      port = found;
    } catch (error) {
      if (closed) return;
      closed = true;
      events.onClose(openFailure(error));
      return;
    }
    if (closed) {
      await shut();
      return;
    }
    events.onOpen();
    reading = readUntilGone(port);
    await reading;
    if (closed) return;
    closed = true;
    await shut();
    events.onClose("unplugged");
  })();

  return {
    write(bytes) {
      writes = writes.then(async () => {
        if (closed || !port?.writable) return;
        writer = port.writable.getWriter();
        try {
          await writer.write(bytes);
        } catch {
          if (!closed) events.onWarning("writeFailed");
        } finally {
          writer.releaseLock();
          writer = null;
        }
      });
    },
    sendBreak() {
      const target = port;
      if (closed || !target) return;
      target
        .setSignals({ break: true })
        .then(() => new Promise((done) => setTimeout(done, BREAK_MS)))
        .then(() => target.setSignals({ break: false }))
        .catch(() => {
          if (!closed) events.onWarning("breakFailed");
        });
    },
    close() {
      if (closed) return;
      closed = true;
      void shut();
    },
  };
}

/** A port the user picked in this browser. */
export function webSerialDevice(picked: WebSerialPort): SerialDevice {
  let port = picked;
  let opened = false;
  return {
    name: "",
    open(line, events) {
      const find = async () => {
        if (!opened) {
          opened = true;
          return port;
        }
        const next = await findAgain(port);
        if (next) port = next;
        return next;
      };
      return connect(find, line, events);
    },
  };
}
