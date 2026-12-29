import { Client, type ConnectConfig } from "ssh2";
import type { PluginSshPromptChannel } from "../../plugins/sdk/backend.js";
import {
  connectionLog,
  newSessionId,
  type ConnectionLog,
  type MetricsHost,
} from "./helpers.js";
import { type FeatureLogger } from "../shared/logger.js";
import { sessionKey, type MetricsSessions } from "./sessions.js";
import {
  hostKeyRefusalReason,
  hostKeyRefusalText,
  isHostKeyRefusal,
} from "../shared/host-key-refusal.js";
import type { FeatureSsh } from "../ssh.js";
import { getErrorMessage } from "../../utils/error-message.js";

const CONNECT_TIMEOUT_MS = 60_000;
const MAX_TOTP_ATTEMPTS = 3;

type StartResult =
  | { status: 200; body: Record<string, unknown> }
  | { status: 400 | 401 | 409 | 500; body: Record<string, unknown> };

export interface InteractiveDeps {
  ssh: FeatureSsh;
  sessions: MetricsSessions;
  log: FeatureLogger;
  registerViewer: (hostId: number, sessionId: string, userId: string) => void;
  /** Refreshes the poller when a new interactive connection is ready. */
  sessionConnected?: (hostId: number) => void;
}

function stageForError(message: string): [string, string] {
  if (message.includes("ENOTFOUND") || message.includes("getaddrinfo")) {
    return ["dns", `DNS resolution failed: ${message}`];
  }
  if (message.includes("ECONNREFUSED") || message.includes("ETIMEDOUT")) {
    return ["tcp", `TCP connection failed: ${message}`];
  }
  if (message.includes("handshake") || message.includes("key exchange")) {
    return ["handshake", `SSH handshake failed: ${message}`];
  }
  if (/authentication/i.test(message)) {
    return ["auth", `Authentication failed: ${message}`];
  }
  if (isHostKeyRefusal(message)) {
    return ["handshake", hostKeyRefusalText(message)];
  }
  return ["error", `SSH connection failed: ${message}`];
}

/**
 * Opens a connection from the tab, where a person can answer a TOTP prompt,
 * and keeps it for polling. Resolves with the HTTP answer.
 */
export async function startInteractive(
  deps: InteractiveDeps,
  target: MetricsHost,
  userId: string,
  keyPassword?: string,
): Promise<StartResult> {
  // The passphrase a person typed only lives on this one connection.
  const host = keyPassword ? { ...target, keyPassword } : target;
  const { ssh, sessions, log } = deps;
  const logs: ConnectionLog[] = [
    connectionLog("info", "stats_connecting", "Starting metrics collection"),
    connectionLog("info", "dns", `Resolving DNS for ${host.ip}`),
    connectionLog("info", "tcp", `Connecting to ${host.ip}:${host.port}`),
    connectionLog("info", "handshake", "Initiating SSH handshake"),
  ];
  if (host.authType === "password") {
    logs.push(connectionLog("info", "auth", "Authenticating with password"));
  } else if (host.authType === "key") {
    logs.push(connectionLog("info", "auth", "Authenticating with SSH key"));
  }

  const key = sessionKey(host.id, userId);
  if (sessions.get(key)?.isConnected) {
    logs.push(
      connectionLog(
        "success",
        "stats_polling",
        "Using existing metrics session",
      ),
    );
    const viewerSessionId = newSessionId("viewer");
    deps.registerViewer(host.id, viewerSessionId, userId);
    return {
      status: 200,
      body: { success: true, viewerSessionId, connectionLogs: logs },
    };
  }

  const client = new Client();
  const prepared = await ssh.prepare(host, {
    purpose: "metrics",
    client,
    log: (level, message) => logs.push(connectionLog(level, "auth", message)),
  });
  const config = prepared.config as ConnectConfig;
  config.readyTimeout = CONNECT_TIMEOUT_MS;
  if (prepared.outcome.status !== "ready") {
    const outcome = prepared.outcome;
    if (outcome.status === "error" && outcome.code === "passphrase-required") {
      logs.push(connectionLog("info", "auth", outcome.message));
      return {
        status: 200,
        body: {
          success: false,
          status: "passphrase_required",
          connectionLogs: logs,
        },
      };
    }
    logs.push(connectionLog("error", "auth", outcome.message));
    if (outcome.status === "interaction-required") {
      return {
        status: 401,
        body: {
          error: outcome.message,
          requiresAuthInteraction: outcome.interaction,
          ...(outcome.flag ? { [outcome.flag]: true } : {}),
          connectionLogs: logs,
        },
      };
    }
    // The stats tab cannot ask, so it says so once and stops retrying.
    const needsLogin = outcome.status === "error" && !!outcome.askable;
    return {
      status: 400,
      body: {
        error: outcome.message,
        connectionLogs: logs,
        ...(needsLogin ? { status: "password_required" } : {}),
      },
    };
  }

  try {
    const result = await new Promise<Record<string, unknown>>(
      (resolve, reject) => {
        let settled = false;
        const settle = (fn: () => void) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          fn();
        };
        const timeout = setTimeout(
          () =>
            settle(() => {
              client.end();
              reject(new Error("Connection timeout"));
            }),
          CONNECT_TIMEOUT_MS,
        );

        client.on(
          "keyboard-interactive",
          async (name, instructions, _lang, prompts, finish) => {
            // A handler in a plugin process answers with a Promise.
            const decision = await Promise.resolve(
              ssh.classifyKeyboardInteractive(
                { name, instructions, prompts },
                host,
              ),
            );
            if (decision.kind !== "totp") {
              finish(ssh.autoResponses(prompts, host.password));
              return;
            }
            const sessionId = newSessionId("totp");
            sessions.addPending({
              client,
              finish,
              config,
              createdAt: Date.now(),
              sessionId,
              hostId: host.id,
              userId,
              prompts: prompts.map((p) => ({
                prompt: p.prompt,
                echo: p.echo ?? false,
              })),
              totpPromptIndex: decision.promptIndex,
              resolvedPassword: host.password ?? undefined,
              totpAttempts: 0,
            });
            logs.push(
              connectionLog("info", "stats_totp", "TOTP verification required"),
            );
            settle(() =>
              resolve({
                success: false,
                requires_totp: true,
                sessionId,
                prompt: prompts[decision.promptIndex].prompt,
              }),
            );
          },
        );

        client.on("ready", () =>
          settle(() => {
            logs.push(
              connectionLog(
                "success",
                "connected",
                "SSH connection established successfully",
              ),
              connectionLog(
                "success",
                "stats_polling",
                "Metrics session established",
              ),
            );
            sessions.open(key, {
              client,
              isConnected: true,
              lastActive: Date.now(),
              activeOperations: 0,
              hostId: host.id,
              userId,
            });
            deps.sessionConnected?.(host.id);
            const viewerSessionId = newSessionId("viewer");
            deps.registerViewer(host.id, viewerSessionId, userId);
            resolve({ success: true, viewerSessionId });
          }),
        );

        client.on("error", (error) =>
          settle(() => {
            const message = getErrorMessage(error);
            const [stage, text] = stageForError(message);
            logs.push(connectionLog("error", stage, text));
            const untrusted =
              isHostKeyRefusal(message) &&
              hostKeyRefusalReason(message) === "unverified";
            log[untrusted ? "warn" : "error"](
              "SSH connection error in metrics/start",
              {
                operation: "metrics_start_ssh_error",
                hostId: host.id,
                error: message,
              },
            );
            reject(error);
          }),
        );

        if (Array.isArray(host.jumpHosts) && host.jumpHosts.length > 0) {
          logs.push(
            connectionLog("info", "proxy", "Connecting via jump host chain"),
          );
        }
        const jumpHostPrompt: PluginSshPromptChannel = {
          ask: (request) =>
            new Promise((answer) => {
              if (request.kind !== "totp" || settled) {
                answer(null);
                return;
              }
              const sessionId = newSessionId("totp");
              sessions.addPending({
                client,
                finish: (responses) => answer(responses[0] ?? null),
                config,
                createdAt: Date.now(),
                sessionId,
                hostId: host.id,
                userId,
                prompts: [{ prompt: request.prompt, echo: false }],
                totpPromptIndex: 0,
                resolvedPassword: host.password ?? undefined,
                totpAttempts: 0,
              });
              logs.push(
                connectionLog(
                  "info",
                  "stats_totp",
                  "Jump host TOTP verification required",
                ),
              );
              settle(() =>
                resolve({
                  success: false,
                  requires_totp: true,
                  sessionId,
                  prompt: request.prompt,
                }),
              );
            }),
        };
        ssh
          .openTransport(host, config as Record<string, unknown>, {
            prompt: jumpHostPrompt,
          })
          .then((transport) => {
            if (transport.jumpClient) {
              const jumpClient = transport.jumpClient as Client;
              client.on("close", () => jumpClient.end());
            }
            client.connect(config);
          })
          .catch((error) => {
            // Already answered with a jump host prompt: fail the pending submit.
            if (settled) client.emit("error", error);
            settle(() => {
              logs.push(
                connectionLog(
                  "error",
                  "proxy",
                  `Connection setup failed: ${getErrorMessage(error)}`,
                ),
              );
              reject(error);
            });
          });
      },
    );
    return { status: 200, body: { ...result, connectionLogs: logs } };
  } catch (error) {
    const message = getErrorMessage(error);
    logs.push(
      connectionLog(
        "error",
        "stats_connecting",
        `Failed to start metrics: ${message}`,
      ),
    );
    return {
      // Not a server fault: the user has to trust the host in a terminal first.
      status: isHostKeyRefusal(message) ? 409 : 500,
      body: {
        error: message || "Failed to start metrics collection",
        connectionLogs: logs,
      },
    };
  }
}

type TotpResult = { status: number; body: Record<string, unknown> };

/** Sends the TOTP code a person typed and keeps the connection on success. */
export async function submitTotp(
  deps: InteractiveDeps,
  userId: string,
  sessionId: string,
  totpCode: string,
): Promise<TotpResult> {
  const { sessions, log } = deps;
  const session = sessions.getPending(sessionId);
  if (!session) {
    return {
      status: 404,
      body: { error: "TOTP session not found or expired" },
    };
  }
  if (session.userId !== userId) {
    return { status: 403, body: { error: "Unauthorized" } };
  }

  session.totpAttempts++;
  if (session.totpAttempts > MAX_TOTP_ATTEMPTS) {
    sessions.dropPending(sessionId, true);
    return { status: 429, body: { error: "Too many TOTP attempts" } };
  }

  const passwordFor = (prompt: string) =>
    /password/i.test(prompt) && session.resolvedPassword
      ? session.resolvedPassword
      : "";

  try {
    const responses = (session.prompts || []).map((p, index) =>
      index === session.totpPromptIndex
        ? totpCode.trim()
        : passwordFor(p.prompt),
    );

    const ready = new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error("TOTP verification timeout")),
        30_000,
      );
      session.client.once(
        "keyboard-interactive",
        (_name, _instructions, _lang, prompts, finish) => {
          log.warn("Second keyboard-interactive received after TOTP", {
            operation: "totp_second_keyboard_interactive",
            hostId: session.hostId,
          });
          finish(prompts.map((p) => passwordFor(p.prompt)));
        },
      );
      session.client.once("ready", () => {
        clearTimeout(timeout);
        resolve();
      });
      session.client.once("error", (error) => {
        clearTimeout(timeout);
        reject(error);
      });
    });

    session.finish(responses);
    await ready;

    sessions.open(sessionKey(session.hostId, userId), {
      client: session.client,
      isConnected: true,
      lastActive: Date.now(),
      activeOperations: 0,
      hostId: session.hostId,
      userId,
    });
    sessions.dropPending(sessionId);
    deps.sessionConnected?.(session.hostId);

    const viewerSessionId = newSessionId("viewer");
    deps.registerViewer(session.hostId, viewerSessionId, userId);
    return { status: 200, body: { success: true, viewerSessionId } };
  } catch (error) {
    log.error("TOTP verification failed", {
      operation: "totp_verification_failed",
      hostId: session.hostId,
      error: getErrorMessage(error),
    });
    if (session.totpAttempts >= MAX_TOTP_ATTEMPTS) {
      sessions.dropPending(sessionId, true);
    }
    return {
      status: 401,
      body: {
        error: "TOTP verification failed",
        attemptsRemaining: Math.max(
          0,
          MAX_TOTP_ATTEMPTS - session.totpAttempts,
        ),
      },
    };
  }
}
