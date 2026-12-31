import { AsyncResource } from "node:async_hooks";
import { StringDecoder } from "node:string_decoder";
import type { Client, ClientChannel } from "ssh2";
import { WebSocket, type RawData } from "ws";
import type { PluginWebSocketConnection } from "../../plugins/sdk/backend.js";
import {
  recordSocketTerminal,
  setRecording,
  type TerminalRecorder,
} from "../session-recording/terminal.js";
import { type ContainerRuntime } from "./container-runtime.js";
import {
  consoleCommand,
  containerCommand,
  prepareExec,
  type DockerCli,
} from "./docker-cli.js";
import { readDockerHostSettings, withSudoPassword } from "./host-settings.js";
import { CONTAINER_ID_RE } from "./helpers.js";
import { detectWindows } from "./connect.js";
import {
  HOST_ADDRESS_MISMATCH_MESSAGE,
  HOST_NOT_ON_THIS_SERVER_MESSAGE,
  HOST_LOGIN_REQUIRED_MESSAGE,
  hostAddressMismatch,
} from "../shared/host-identity.js";
import { asObject, asString } from "../../utils/values.js";
import { getErrorMessage } from "../../utils/error-message.js";
import {
  parseWsMessage,
  toTerminalDimension,
} from "../shared/socket-messages.js";
import { type FeatureLogger } from "../shared/logger.js";
import type { FeatureContext } from "../types.js";

const SHELLS = ["bash", "sh", "ash", "zsh"];
const PING_MS = 30_000;
/**
 * docker exec misses a size that comes just after it starts. It listens a few
 * milliseconds after the first output.
 */
const LISTENS_MS = 500;

interface ConsoleSession {
  client: Client;
  dispose: () => void;
  stream: ClientChannel | null;
  recorder: TerminalRecorder | null;
  /** Docker listens for new sizes. */
  listens: boolean;
  /** A size that came before that. */
  size: { cols: number; rows: number } | null;
  hostId: number;
  containerId: string;
  runtime: ContainerRuntime;
}

/** A console's container and where its commands run. */
interface Target {
  client: Client;
  cli: DockerCli;
  containerId: string;
  isWindows: boolean;
}

/** What a docker command prints, or nothing when it fails. */
function outputOf(
  { client, cli, isWindows }: Target,
  command: string,
): Promise<string> {
  return new Promise((resolve) => {
    const run = prepareExec(cli, containerCommand(cli, command, isWindows));
    client.exec(run.command, (err, stream) => {
      if (err) return resolve("");
      if (run.stdin) stream.write(run.stdin);
      let output = "";
      stream.on("data", (data: Buffer) => {
        output += data.toString();
      });
      stream.on("close", (code: number) =>
        resolve(code === 0 ? output.trim() : ""),
      );
      stream.stderr.on("data", () => {});
      stream.stderr.on("error", () => {});
      stream.on("error", () => resolve(""));
    });
  });
}

/** Asked of the container's own sh, since many images have no `which`. */
async function shellExists(target: Target, shell: string): Promise<boolean> {
  const test = `test -x /bin/${shell} && echo yes`;
  return !!(await outputOf(
    target,
    `exec ${target.containerId} /bin/sh -c "${test}"`,
  ));
}

/** The name people know the container by, its short id when that fails. */
async function containerName(target: Target): Promise<string> {
  const name = await outputOf(
    target,
    `inspect --format '{{.Name}}' ${target.containerId}`,
  );
  // Windows cmd keeps the quotes.
  return (
    name.replace(/^'?\/?|'$/g, "").slice(0, 128) ||
    target.containerId.slice(0, 12)
  );
}

async function pickShell(
  target: Target,
  requested: string | undefined,
): Promise<string> {
  if (requested && (await shellExists(target, requested))) return requested;
  for (const shell of ["bash", "sh", "ash"]) {
    if (await shellExists(target, shell)) return shell;
  }
  return "sh";
}

interface ConnectRequest {
  hostId: number;
  syncId: string | null;
  hostIp: unknown;
  containerId: string;
  shell: string | undefined;
  cols: number;
  rows: number;
}

/** What the page asked to open, or why that is refused. */
function readConnect(data: unknown): ConnectRequest | string {
  const payload = asObject(data);
  const hostConfig = asObject(payload.hostConfig);
  const hostId = Number(hostConfig.id);
  const containerId = asString(payload.containerId);
  const shell = asString(payload.shell) || undefined;
  if (!hostId || !containerId) {
    return "Host configuration and container ID are required";
  }
  if (!CONTAINER_ID_RE.test(containerId)) return "Invalid container ID";
  if (shell && !SHELLS.includes(shell)) return "Invalid shell";
  return {
    hostId,
    syncId: typeof hostConfig.syncId === "string" ? hostConfig.syncId : null,
    hostIp: hostConfig.ip,
    containerId,
    shell,
    cols: toTerminalDimension(payload.cols) || 80,
    rows: toTerminalDimension(payload.rows) || 24,
  };
}

/** The host and its Docker settings, or why no console opens there. */
async function findHost(
  ctx: FeatureContext,
  log: FeatureLogger,
  { hostId, syncId, hostIp }: ConnectRequest,
  userId: string,
) {
  // syncId names the host on both sides of a sync pair; the numeric id only
  // names it in the database the client is displaying.
  const host = await ctx.ssh.resolveHost(hostId, {
    syncId,
    allowMissingLogin: true,
  });
  if (host?.loginRequired === true) return HOST_LOGIN_REQUIRED_MESSAGE;
  if (!host) {
    return syncId ? HOST_NOT_ON_THIS_SERVER_MESSAGE : "Host not found";
  }
  if (!syncId && hostAddressMismatch(hostIp, host.ip)) {
    log.error("Refusing Docker console: host id resolves elsewhere", {
      hostId,
      userId,
    });
    return HOST_ADDRESS_MISMATCH_MESSAGE;
  }
  const settings = await readDockerHostSettings(ctx, host.id);
  if (!settings.enabled) {
    return "Docker is not enabled for this host. Enable it in Host Settings.";
  }
  return { host, settings };
}

/** Passes what the shell prints to the page and sends sizes it missed. */
function relayShell(
  stream: ClientChannel,
  current: ConsoleSession,
  send: (message: object) => void,
  { isCurrent, end }: { isCurrent: () => boolean; end: () => void },
) {
  // Buffers split multi-byte UTF-8 sequences across chunks.
  const decoder = new StringDecoder("utf-8");
  stream.once("data", () => {
    setTimeout(() => {
      current.listens = true;
      if (!current.size || !isCurrent()) return;
      const { cols, rows } = current.size;
      stream.setWindow(rows, cols, rows, cols);
    }, LISTENS_MS);
  });
  stream.on("data", (chunk: Buffer) => {
    const text = decoder.write(chunk);
    if (!text) return;
    current.recorder?.output(text);
    send({ type: "output", data: text });
  });
  stream.stderr.on("data", () => {});
  stream.stderr.on("error", () => {});
  stream.on("error", (error: Error) => {
    send({ type: "error", message: `Console error: ${error.message}` });
  });
  stream.on("close", () => {
    send({ type: "disconnected", message: "Console session ended" });
    if (isCurrent()) end();
  });
}

/**
 * The container console at /plugin-ws/docker/console.
 *
 * Public with optionalAuth: core still resolves the caller's token, and the
 * handler refuses a socket without a user or without docker.use. Every live
 * console is closed when the plugin deactivates.
 */
export function registerConsole(ctx: FeatureContext, log: FeatureLogger): void {
  const live = new Set<() => void>();
  ctx.disposables.add(() => {
    for (const end of [...live]) end();
    live.clear();
  });

  const onConnection = (connection: PluginWebSocketConnection) => {
    const ws = connection.socket as WebSocket;
    const userId = connection.userId;
    // Asked while the listeners below already take the first message.
    const allowed = userId
      ? ctx.rbac.hasFor(userId, "use").catch(() => false)
      : Promise.resolve(false);

    let session: ConsoleSession | null = null;
    // Bumped by every connect and disconnect, so a slow connect that lost
    // the race drops its client instead of leaking it.
    let attempt = 0;
    const send = (message: object) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
    };

    const endSession = () => {
      if (!session) return;
      const current = session;
      session = null;
      current.stream?.end();
      void current.recorder?.end();
      current.dispose();
    };

    const pingTimer = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) ws.ping();
    }, PING_MS);

    const cleanup = () => {
      attempt++;
      clearInterval(pingTimer);
      endSession();
      live.delete(shutdown);
    };
    const shutdown = () => {
      cleanup();
      try {
        ws.close(1001, "Docker plugin disabled");
      } catch {
        // already closed
      }
    };
    live.add(shutdown);

    /** Picks a shell, starts the recording and runs it. */
    const openShell = async (
      current: ConsoleSession,
      target: Target,
      request: ConnectRequest,
      hostName: string,
    ) => {
      const isCurrent = () => session === current;
      const { shell, cols, rows, containerId } = request;
      const [shellToUse, name] = await Promise.all([
        pickShell(target, shell),
        containerName(target),
      ]);
      if (!isCurrent()) return;

      const recorder = await recordSocketTerminal(
        {
          hostId: current.hostId,
          target: `${name} on ${hostName}`,
          userId,
          protocol: "docker",
          cols,
          rows,
        },
        send,
        () => {
          if (isCurrent()) endSession();
        },
      );
      if (!recorder) return;
      if (!isCurrent()) return void recorder.end();
      current.recorder = recorder;

      const run = consoleCommand(
        target.cli,
        `exec -it ${containerId} /bin/${shellToUse}`,
        { cols, rows },
        target.isWindows,
      );
      target.client.exec(
        run.command,
        run.pty ? { pty: { term: "xterm-256color", cols, rows } } : {},
        (err, stream) => {
          if (err) {
            send({
              type: "error",
              message: `Failed to start console: ${err.message}`,
            });
            if (isCurrent()) endSession();
            return;
          }
          if (!isCurrent()) {
            stream.end();
            return;
          }
          current.stream = stream;
          if (run.stdin) stream.write(run.stdin);
          relayShell(stream, current, send, { isCurrent, end: endSession });
          send({
            type: "connected",
            data: {
              shell: shellToUse,
              requestedShell: shell,
              shellChanged: !!shell && shell !== shellToUse,
            },
          });
        },
      );
    };

    const connect = async (data: unknown) => {
      const myAttempt = ++attempt;
      if (!connection.isDataUnlocked()) {
        send({
          type: "error",
          message: "Session expired - please log in again",
        });
        return;
      }
      const request = readConnect(data);
      if (typeof request === "string") {
        send({ type: "error", message: request });
        return;
      }
      const { hostId, containerId } = request;

      endSession();
      let opened: ConsoleSession | null = null;

      try {
        const found = await findHost(ctx, log, request, userId);
        if (typeof found === "string") {
          send({ type: "error", message: found });
          return;
        }
        const { host, settings } = found;
        const { client, dispose } = await ctx.ssh.connect(host, {
          purpose: "docker-console",
          profile: "stream",
          timeoutMs: 65_000,
        });
        if (ws.readyState !== WebSocket.OPEN || myAttempt !== attempt) {
          dispose();
          return;
        }
        const current: ConsoleSession = {
          client,
          dispose,
          stream: null,
          recorder: null,
          listens: false,
          size: null,
          hostId: host.id,
          containerId,
          runtime: settings.runtime,
        };
        session = opened = current;

        const [cli, isWindows] = await Promise.all([
          withSudoPassword(ctx, settings.cli, host.id, host),
          detectWindows(client),
        ]);
        await openShell(
          current,
          { client, cli, containerId, isWindows },
          request,
          `${host.name || host.ip}`,
        );
      } catch (error) {
        log.error("Failed to connect to container", error, {
          hostId,
          containerId,
        });
        send({
          type: "error",
          message: getErrorMessage(error, "Failed to connect to container"),
        });
        // Nothing will run on this login, so it does not stay open.
        if (opened && session === opened) endSession();
      }
    };

    ws.on(
      "message",
      AsyncResource.bind(async (raw: RawData) => {
        let type: string;
        let data: unknown;
        try {
          ({ type, data } = parseWsMessage(raw));
        } catch (error) {
          send({ type: "error", message: getErrorMessage(error) });
          return;
        }
        if (type === "connect" && !(await allowed)) return;

        switch (type) {
          case "connect":
            await connect(data);
            break;
          case "input": {
            const input = asString(data);
            if (!input || !session?.stream) break;
            session.recorder?.input(input);
            session.stream.write(input);
            break;
          }
          case "resize": {
            const size = asObject(data);
            const cols = toTerminalDimension(size.cols);
            const rows = toTerminalDimension(size.rows);
            if (session && cols && rows) {
              if (session.listens) {
                session.stream?.setWindow(rows, cols, rows, cols);
              } else {
                session.size = { cols, rows };
              }
              session.recorder?.resize(cols, rows);
            }
            break;
          }
          case "set_recording":
            await setRecording(session?.recorder, asObject(data).on, send);
            break;
          case "disconnect":
            attempt++;
            if (session) {
              endSession();
              send({
                type: "disconnected",
                message: "Disconnected from container",
              });
            }
            break;
          case "ping":
            send({ type: "pong" });
            break;
          default:
            log.warn("Unknown docker console message", { type });
        }
      }),
    );

    ws.on("close", cleanup);
    ws.on("error", (error: Error) => {
      log.error("Docker console socket error", error);
      cleanup();
    });
    void allowed.then((ok) => {
      if (!ok) ws.close(1008, "Authentication required");
    });
  };

  ctx.ws.route("/console", onConnection, { public: true, optionalAuth: true });
}
