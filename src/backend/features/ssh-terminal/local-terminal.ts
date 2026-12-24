import { hostname } from "node:os";
import type {
  PluginLocalPty,
  PluginWebSocketConnection,
} from "../../plugins/sdk/backend.js";
import { listLocalShells } from "../../plugins/desktop-local/local-shells.js";
import {
  recordSocketTerminal,
  setRecording,
  type TerminalRecorder,
} from "../session-recording/terminal.js";
import type { FeatureContext } from "../types.js";
import { hookForProgram, powershellArgs } from "./shell-hooks.js";
import { ShellSetup } from "./shell-setup.js";
import { getErrorMessage } from "../../utils/error-message.js";

interface Socket {
  readyState: number;
  send: (data: string) => void;
  close: (code?: number, reason?: string) => void;
  on: (event: string, listener: (...args: never[]) => void) => unknown;
}

const OPEN = 1;
const MAX_BUFFERED = 1024 * 1024;
const MAX_WRITE = 64 * 1024;

function clampSize(value: unknown, min: number, max: number, fallback: number) {
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}

/**
 * One socket is one local shell. The shell dies with the socket, and only the
 * user who opened the socket can reach it.
 *
 * Client sends: {type:"ready"}, {type:"input",data}, {type:"resize",cols,rows},
 * {type:"set_recording",on}
 * Server sends: {type:"shells",shells}, {type:"started",shell},
 * {type:"data",data}, {type:"exit",exitCode},
 * {type:"error",message,code?}, {type:"recording",active,required,cutShort?}
 */
export function createLocalTerminalSocket(ctx: FeatureContext) {
  const sockets = new Set<Socket>();

  async function handleConnection(
    connection: PluginWebSocketConnection,
  ): Promise<void> {
    const ws = connection.socket as Socket;
    const request = connection.request as { url?: string };
    sockets.add(ws);
    ws.on("close", (() => sockets.delete(ws)) as never);

    const send = (payload: object) => {
      if (ws.readyState === OPEN) ws.send(JSON.stringify(payload));
    };

    if (!connection.userId) {
      ws.close(1008, "Authentication required");
      return;
    }
    if (!(await ctx.desktop.local.available())) {
      send({
        type: "error",
        message: "The local terminal only works in the desktop app",
      });
      ws.close(1008, "Desktop only");
      return;
    }

    const params = new URL(request.url ?? "", "http://localhost").searchParams;
    const cols = clampSize(params.get("cols"), 2, 500, 80);
    const rows = clampSize(params.get("rows"), 1, 300, 24);
    const shell = params.get("shell") ?? undefined;
    const integration = params.get("integration") === "auto";
    // What this machine can start, by id. Paths stay here.
    send({
      type: "shells",
      shells: listLocalShells().map(({ id, name, custom }) => ({
        id,
        name,
        custom: !!custom,
      })),
    });

    let recorder: TerminalRecorder | null = null;
    ws.on("close", (() => void recorder?.end()) as never);
    recorder = await recordSocketTerminal(
      {
        hostId: null,
        target: hostname(),
        userId: connection.userId,
        protocol: "local",
        cols,
        rows,
      },
      send,
      () => ws.close(1008, "Recording required"),
    );
    if (!recorder) return;

    let pty: PluginLocalPty;
    try {
      const options = {
        cols,
        rows,
        shell,
        ...(integration
          ? { powershellArgs: powershellArgs("powershell") }
          : {}),
      };
      pty = await ctx.desktop.local.pty.spawn(options);
    } catch (error) {
      send({
        type: "error",
        message: getErrorMessage(error),
      });
      ws.close(1011, "Could not start");
      return;
    }
    if (ws.readyState !== OPEN) {
      pty.kill();
      void recorder.end();
      return;
    }

    let ready = false;
    let buffered = "";
    const show = (data: string) => {
      if (!data) return;
      recorder.output(data);
      if (!ready) {
        buffered = (buffered + data).slice(-MAX_BUFFERED);
        return;
      }
      send({ type: "data", data });
    };
    const hook = integration ? hookForProgram(pty.shell) : null;
    const setup =
      hook && hook !== "powershell"
        ? new ShellSetup({
            shell: hook,
            write: (data) => pty.write(data),
            show,
            onDone: (result) =>
              ctx.log.info(`Shell integration in the local shell: ${result}`),
          })
        : null;
    const stopData = pty.onData((data) => show(setup?.output(data) ?? data));
    const stopExit = pty.onExit((exitCode) => {
      send({ type: "exit", exitCode });
      ws.close(1000, "Exited");
    });

    ws.on("message", ((raw: Buffer | string) => {
      let message: Record<string, unknown>;
      try {
        message = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (message.type === "ready") {
        ready = true;
        if (buffered) {
          send({ type: "data", data: buffered });
          buffered = "";
        }
      } else if (
        message.type === "input" &&
        typeof message.data === "string" &&
        message.data.length <= MAX_WRITE
      ) {
        recorder.input(message.data);
        if (!setup?.input(message.data)) pty.write(message.data);
      } else if (message.type === "resize") {
        const size = [Number(message.cols), Number(message.rows)] as const;
        pty.resize(...size);
        if (size.every((n) => Number.isInteger(n) && n > 0)) {
          recorder.resize(...size);
        }
      } else if (message.type === "set_recording") {
        void setRecording(recorder, message.on, send);
      }
    }) as never);

    ws.on("close", (() => {
      setup?.close();
      stopData();
      stopExit();
      pty.kill();
    }) as never);

    send({ type: "started", shell: pty.shell });
  }

  function closeAll() {
    for (const ws of sockets) ws.close(1001, "Plugin stopped");
    sockets.clear();
  }

  return { handleConnection, closeAll };
}
