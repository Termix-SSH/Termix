import { access } from "node:fs/promises";
import { StringDecoder } from "node:string_decoder";
import type { SerialPort } from "serialport";
import type { WebSocket } from "ws";
import type { PluginWebSocketConnection } from "../../plugins/sdk/backend.js";
import { isEmbeddedBackend } from "../../http/embedded-host.js";
import { toTerminalDimension } from "../shared/socket-messages.js";
import {
  recordSocketTerminal,
  setRecording,
  type TerminalRecorder,
} from "../session-recording/terminal.js";
import type { FeatureLog } from "../types.js";
import {
  readLineSettings,
  type SerialErrorCode,
  type SerialLineSettings,
  type SerialPortEntry,
} from "../../../types/serial/settings.js";
import { getErrorMessage } from "../../utils/error-message.js";

const MAX_MESSAGE_BYTES = 1024 * 1024;
const BREAK_MS = 250;
const PRESENCE_MS = 1000;
const TICK_MS = 15;

/** What the system says when a port does not open. */
export function openErrorCode(error: unknown): SerialErrorCode {
  const text = getErrorMessage(error);
  // Windows answers "Access denied" for a port another program holds.
  if (/busy|cannot lock|access denied/i.test(text)) return "inUse";
  if (/permission denied/i.test(text)) return "noAccess";
  if (/no such|not found|cannot find/i.test(text)) return "notFound";
  return "openFailed";
}

async function listPorts(): Promise<SerialPortEntry[]> {
  const { SerialPort: Port } = await import("serialport");
  return (await Port.list()).map((port) => {
    const name =
      (port as { friendlyName?: string }).friendlyName || port.manufacturer;
    return { path: port.path, ...(name ? { name } : {}) };
  });
}

async function createPort(
  path: string,
  line: SerialLineSettings,
): Promise<SerialPort> {
  const { SerialPort: Port } = await import("serialport");
  return new Port({
    path,
    baudRate: line.baudRate,
    dataBits: line.dataBits,
    stopBits: line.stopBits,
    parity: line.parity,
    rtscts: line.flowControl === "hardware",
    xon: line.flowControl === "software",
    xoff: line.flowControl === "software",
    autoOpen: false,
  });
}

/**
 * Two gaps in serialport 13, both seen on Linux:
 * - Its native callbacks never run waiting promises, so what the device sends
 *   sits there until something else happens in the process. The tick is that.
 * - An unplugged port reads as empty forever and never closes, so look
 *   whether its device file is still there.
 */
function watchPort(port: SerialPort): void {
  const timers = [setInterval(() => {}, TICK_MS)];
  if (process.platform !== "win32") {
    const checkPresence = () =>
      access(port.path).catch(() => {
        if (port.isOpen) port.close();
      });
    timers.push(setInterval(() => void checkPresence(), PRESENCE_MS));
  }
  port.once("close", () => timers.forEach((timer) => clearInterval(timer)));
}

function parseMessage(raw: unknown): { type: string; data: unknown } | null {
  const text = String(raw);
  if (Buffer.byteLength(text) > MAX_MESSAGE_BYTES) return null;
  try {
    const message = JSON.parse(text);
    return typeof message?.type === "string" ? message : null;
  } catch {
    return null;
  }
}

/** What a recording is listed as: the device's name and where it is. */
function portLabel(ports: SerialPortEntry[], path: string): string {
  const name = ports.find((entry) => entry.path === path)?.name;
  if (!name) return path;
  return name.includes(path) ? name : `${name} (${path})`;
}

/**
 * One socket is at most one open port, and the port closes with the socket.
 *
 * Client sends: {type:"list"}, {type:"connect",data:{path,...line,cols,rows}},
 * {type:"resize",data:{cols,rows}},
 * {type:"input",data}, {type:"break"}, {type:"set_recording",on}
 * Server sends: {type:"ports",data}, {type:"connected"}, {type:"data",data},
 * {type:"disconnected"}, {type:"error",code},
 * {type:"recording",active,required,cutShort?}
 *
 * Bytes travel as latin1 strings, so the page decides how to decode them.
 */
export function createSerialConsole(log: FeatureLog) {
  const sockets = new Set<WebSocket>();

  function handleConnection(connection: PluginWebSocketConnection): void {
    const ws = connection.socket as WebSocket;
    const send = (message: object) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
    };
    const fail = (code: SerialErrorCode) => send({ type: "error", code });

    if (!connection.userId) {
      ws.close(1008, "Authentication required");
      return;
    }
    // On a server the ports belong to the server, not to the person.
    if (!isEmbeddedBackend()) {
      fail("desktopOnly");
      ws.close(1008, "Desktop only");
      return;
    }

    sockets.add(ws);
    const { userId } = connection;
    let port: SerialPort | null = null;
    let recorder: TerminalRecorder | null = null;
    let attempt = 0;

    const dropPort = () => {
      attempt += 1;
      const current = port;
      port = null;
      if (current?.isOpen) current.close();
      void recorder?.end();
      recorder = null;
    };

    async function connect(data: unknown): Promise<void> {
      dropPort();
      const mine = attempt;
      const line = readLineSettings(data);
      const { path, ...size } = (data ?? {}) as Record<string, unknown>;
      if (!line || typeof path !== "string") return fail("badSettings");

      let known: SerialPortEntry[];
      try {
        known = await listPorts();
      } catch (error) {
        log.error("Could not list the serial ports", error);
        if (mine === attempt) fail("listFailed");
        return;
      }
      if (mine !== attempt) return;
      // Any other path would open whatever file or device the page names.
      if (!known.some((entry) => entry.path === path)) return fail("notFound");

      let opened: SerialPort;
      try {
        opened = await createPort(path, line);
      } catch (error) {
        log.error("Could not set up the serial port", error);
        if (mine === attempt) fail("openFailed");
        return;
      }
      if (mine !== attempt) return;

      const recording = await recordSocketTerminal(
        {
          hostId: null,
          target: portLabel(known, path),
          userId,
          protocol: "serial",
          cols: toTerminalDimension(size.cols) || 80,
          rows: toTerminalDimension(size.rows) || 24,
        },
        send,
        dropPort,
      );
      if (!recording) return;
      if (mine !== attempt) return void recording.end();
      recorder = recording;
      // The page shows it as UTF-8, and a character can be split in two.
      const decoder = new StringDecoder("utf8");
      port = opened;
      opened.on("data", (chunk: Buffer) => {
        if (port === opened) {
          recording.output(decoder.write(chunk));
          send({ type: "data", data: chunk.toString("latin1") });
        }
      });
      opened.on("error", (error) => {
        log.warn(`Serial port error: ${error.message}`);
      });
      opened.on("close", () => {
        if (port !== opened) return;
        port = null;
        void recording.end();
        send({ type: "disconnected" });
      });
      opened.open((error) => {
        if (error) {
          log.warn(`Serial port did not open: ${error.message}`);
          if (port !== opened) return;
          port = null;
          void recording.end();
          fail(openErrorCode(error));
          return;
        }
        // The socket closed or asked for another port meanwhile.
        if (port !== opened) {
          opened.close();
          return;
        }
        watchPort(opened);
        send({ type: "connected" });
      });
    }

    function sendBreak(): void {
      const target = port;
      if (!target?.isOpen) return;
      target.set({ brk: true }, (error) => {
        if (error) return fail("breakFailed");
        setTimeout(() => {
          if (target.isOpen) target.set({ brk: false }, () => {});
        }, BREAK_MS);
      });
    }

    ws.on("message", (raw) => {
      const message = parseMessage(raw);
      if (!message) return;
      if (message.type === "list") {
        listPorts().then(
          (ports) => send({ type: "ports", data: ports }),
          (error) => {
            log.error("Could not list the serial ports", error);
            fail("listFailed");
          },
        );
      } else if (message.type === "connect") {
        void connect(message.data);
      } else if (message.type === "input") {
        if (!port?.isOpen || typeof message.data !== "string") return;
        const bytes = Buffer.from(message.data, "latin1");
        recorder?.input(bytes.toString("utf8"));
        port.write(bytes, (error) => {
          if (error) fail("writeFailed");
        });
      } else if (message.type === "resize") {
        const { cols, rows } = (message.data ?? {}) as Record<string, unknown>;
        const size = [toTerminalDimension(cols), toTerminalDimension(rows)];
        if (size[0] && size[1]) recorder?.resize(size[0], size[1]);
      } else if (message.type === "set_recording") {
        void setRecording(recorder, (message as { on?: unknown }).on, send);
      } else if (message.type === "break") {
        sendBreak();
      }
    });

    const cleanup = () => {
      sockets.delete(ws);
      dropPort();
    };
    ws.on("close", cleanup);
    ws.on("error", cleanup);
  }

  function closeAll(): void {
    for (const ws of sockets) ws.close(1001, "Stopped");
    sockets.clear();
  }

  return { handleConnection, closeAll };
}
