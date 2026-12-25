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

/** What a docker command prints, or nothing when it fails. */
function outputOf(
  client: Client,
  cli: DockerCli,
  command: string,
): Promise<string> {
  return new Promise((resolve) => {
    const run = prepareExec(cli, containerCommand(cli, command));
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

async function shellExists(
  client: Client,
  cli: DockerCli,
  containerId: string,
  shell: string,
): Promise<boolean> {
  return !!(await outputOf(client, cli, `exec ${containerId} which ${shell}`));
}

/** The name people know the container by, its short id when that fails. */
async function containerName(
  client: Client,
  cli: DockerCli,
  containerId: string,
): Promise<string> {
  const name = await outputOf(
    client,
    cli,
    `inspect --format '{{.Name}}' ${containerId}`,
  );
  // Windows cmd keeps the quotes.
  return (
    name.replace(/^'?\/?|'$/g, "").slice(0, 128) || containerId.slice(0, 12)
  );
}

async function pickShell(
  client: Client,
  cli: DockerCli,
  containerId: string,
  requested: string | undefined,
): Promise<string> {
  if (requested && (await shellExists(client, cli, containerId, requested)))
    return requested;
  for (const shell of ["bash", "sh", "ash"]) {
    if (await shellExists(client, cli, containerId, shell)) return shell;
  }
  return "sh";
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

  const onConnection = async (connection: PluginWebSocketConnection) => {
    const ws = connection.socket as WebSocket;
    const userId = connection.userId;
    if (!userId || !(await ctx.rbac.hasFor(userId, "use"))) {
      ws.close(1008, "Authentication required");
      return;
    }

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

    const connect = async (data: unknown) => {
      const myAttempt = ++attempt;
      if (!connection.isDataUnlocked()) {
        send({
          type: "error",
          message: "Session expired - please log in again",
        });
        return;
      }
      const payload = asObject(data);
      const hostConfig = asObject(payload.hostConfig);
      const hostId = Number(hostConfig.id);
      const syncId =
        typeof hostConfig.syncId === "string" ? hostConfig.syncId : null;
      const containerId = asString(payload.containerId);
      const shell = asString(payload.shell) || undefined;
      const cols = toTerminalDimension(payload.cols) || 80;
      const rows = toTerminalDimension(payload.rows) || 24;

      if (!hostId || !containerId) {
        send({
          type: "error",
          message: "Host configuration and container ID are required",
        });
        return;
      }
      if (!CONTAINER_ID_RE.test(containerId)) {
        send({ type: "error", message: "Invalid container ID" });
        return;
      }
      if (shell && !SHELLS.includes(shell)) {
        send({ type: "error", message: "Invalid shell" });
        return;
      }

      endSession();

      try {
        // syncId names the host on both sides of a sync pair; the numeric
        // id only names it in the database the client is displaying.
        const host = await ctx.ssh.resolveHost(hostId, {
          syncId,
          allowMissingLogin: true,
        });
        if (host?.loginRequired === true) {
          send({ type: "error", message: HOST_LOGIN_REQUIRED_MESSAGE });
          return;
        }
        if (!host) {
          send({
            type: "error",
            message: syncId
              ? HOST_NOT_ON_THIS_SERVER_MESSAGE
              : "Host not found",
          });
          return;
        }
        if (!syncId && hostAddressMismatch(hostConfig.ip, host.ip)) {
          log.error("Refusing Docker console: host id resolves elsewhere", {
            hostId,
            userId,
          });
          send({ type: "error", message: HOST_ADDRESS_MISMATCH_MESSAGE });
          return;
        }

        const settings = await readDockerHostSettings(ctx, host.id);
        if (!settings.enabled) {
          send({
            type: "error",
            message:
              "Docker is not enabled for this host. Enable it in Host Settings.",
          });
          return;
        }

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
        session = current;

        const cli = await withSudoPassword(ctx, settings.cli, host.id, host);
        const [shellToUse, name] = await Promise.all([
          pickShell(client, cli, containerId, shell),
          containerName(client, cli, containerId),
        ]);
        if (session !== current) return;

        const recorder = await recordSocketTerminal(
          {
            hostId: host.id,
            target: `${name} on ${host.name || host.ip}`,
            userId,
            protocol: "docker",
            cols,
            rows,
          },
          send,
          () => {
            if (session === current) endSession();
          },
        );
        if (!recorder) return;
        if (session !== current) return void recorder.end();
        current.recorder = recorder;

        const run = consoleCommand(
          cli,
          `exec -it ${containerId} /bin/${shellToUse}`,
          { cols, rows },
        );
        client.exec(
          run.command,
          run.pty ? { pty: { term: "xterm-256color", cols, rows } } : {},
          (err, stream) => {
            if (err) {
              send({
                type: "error",
                message: `Failed to start console: ${err.message}`,
              });
              return;
            }
            if (session !== current) {
              stream.end();
              return;
            }
            current.stream = stream;
            if (run.stdin) stream.write(run.stdin);

            // Buffers split multi-byte UTF-8 sequences across chunks.
            const decoder = new StringDecoder("utf-8");
            stream.once("data", () => {
              setTimeout(() => {
                current.listens = true;
                if (!current.size || session !== current) return;
                const { cols, rows } = current.size;
                stream.setWindow(rows, cols, rows, cols);
              }, LISTENS_MS);
            });
            stream.on("data", (chunk: Buffer) => {
              const text = decoder.write(chunk);
              if (!text) return;
              recorder.output(text);
              send({ type: "output", data: text });
            });
            stream.stderr.on("data", () => {});
            stream.stderr.on("error", () => {});
            stream.on("error", (streamErr: Error) => {
              send({
                type: "error",
                message: `Console error: ${streamErr.message}`,
              });
            });
            stream.on("close", () => {
              send({ type: "disconnected", message: "Console session ended" });
              if (session === current) endSession();
            });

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
      } catch (error) {
        log.error("Failed to connect to container", error, {
          hostId,
          containerId,
        });
        send({
          type: "error",
          message: getErrorMessage(error, "Failed to connect to container"),
        });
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
  };

  ctx.ws.route("/console", onConnection, { public: true, optionalAuth: true });
}
