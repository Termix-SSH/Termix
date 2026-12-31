/**
 * connectHost: the one way core and plugins open an SSH connection.
 *
 * Resolve the host (shared overrides, external secrets and owner decryption
 * all happen in resolveHostById), build the config through the host's auth
 * provider, open the transport, then connect with a keyboard-interactive
 * handler that either asks through a prompt channel or fills in the stored
 * password.
 */

import { Client } from "ssh2";
import { connectionGeneration, cutSince } from "../open-connections.js";
import { resolveHostById } from "../host-resolver.js";
import { ConnectPolicyError } from "../connect-policy.js";
import { buildConnectConfig } from "./build-connect-config.js";
import {
  createAutoKeyboardInteractiveHandler,
  createPromptKeyboardInteractiveHandler,
  type KeyboardInteractiveListener,
} from "./keyboard-interactive.js";
import { openSshTransport, type OpenTransportOptions } from "./transport.js";
import type {
  MutableConnectConfig,
  SshAuthLog,
  SshAuthOutcome,
  SshConnectHost,
  SshConnectProfile,
  SshConnectPurpose,
  SshPromptChannel,
} from "./types.js";
import { closeClient } from "../close-client.js";
import { untilAborted } from "./until-aborted.js";
import type { Duplex } from "node:stream";
import { explainHostKeyError } from "../unsupported-key.js";

export class SshConnectError extends Error {
  readonly code: string;
  constructor(readonly outcome: Exclude<SshAuthOutcome, { status: "ready" }>) {
    super(outcome.message);
    this.name = "SshConnectError";
    this.code =
      outcome.status === "error"
        ? outcome.code
        : outcome.status === "interaction-required"
          ? `${outcome.interaction}-required`
          : "retry";
  }
}

export const CHECK_IN_TERMINAL =
  "This host needs a browser check before it connects. Open a terminal to it, finish the check, then try again.";

export class SshHostNotFoundError extends Error {
  constructor(readonly hostId: number) {
    super("Host not found or access denied");
    this.name = "SshHostNotFoundError";
  }
}

interface ConnectHostOptions {
  /** Acting user. Access and credentials are resolved for them. */
  userId: string;
  purpose: SshConnectPurpose;
  /** Keepalive and timeout defaults. Defaults to "background". */
  profile?: SshConnectProfile;
  /** Ask a person for keyboard-interactive answers. Without it, auto-fill. */
  prompt?: SshPromptChannel;
  /** Replaces the keyboard-interactive handler entirely. */
  keyboardInteractive?: KeyboardInteractiveListener;
  /** Config fields to force, e.g. a longer readyTimeout. */
  overrides?: Partial<MutableConnectConfig>;
  /** Time for the login once the host is reached. Defaults to 30s. */
  timeoutMs?: number;
  /** Ends the whole attempt when it fires, with what was opened so far. */
  signal?: AbortSignal;
  /** Use this client instead of a new one. */
  client?: Client;
  transport?: OpenTransportOptions;
  /**
   * An already-open stream to the host (a forwardOut channel through another
   * host). Skips openSshTransport entirely.
   */
  sock?: MutableConnectConfig["sock"];
  log?: SshAuthLog;
  /** Plugin id that asked for the connection. For connect policies. */
  origin?: string;
}

interface SshConnection {
  client: Client;
  jumpClient: Client | null;
  host: SshConnectHost;
  config: MutableConnectConfig;
  /** Ends the connection and its jump chain. Safe to call twice. */
  dispose: () => void;
}

export async function resolveConnectHost(
  target: number | SshConnectHost,
  userId: string,
): Promise<SshConnectHost> {
  if (typeof target !== "number") return target;
  let host: Awaited<ReturnType<typeof resolveHostById>>;
  try {
    host = await resolveHostById(target, userId);
  } catch (error) {
    if (error instanceof ConnectPolicyError) {
      throw new SshConnectError(error.toOutcome());
    }
    throw error;
  }
  if (!host) {
    // A shared host with no login for this user also resolves to null.
    const { PermissionManager } =
      await import("../../rbac/permission-manager.js");
    const access = await PermissionManager.getInstance().canAccessHost(
      userId,
      target,
      "connect",
    );
    if (access.hasAccess) {
      throw new SshConnectError({
        status: "error",
        code: "missing-secret",
        message:
          "You have no login for this host. Add your own login to it first.",
      });
    }
    throw new SshHostNotFoundError(target);
  }
  return host as unknown as SshConnectHost;
}

export async function connectHost(
  target: number | SshConnectHost,
  options: ConnectHostOptions,
): Promise<SshConnection> {
  const host = await resolveConnectHost(target, options.userId);
  const client = options.client ?? new Client();
  const generation = connectionGeneration(host.id);

  const { config, provider, outcome, env } = await buildConnectConfig(host, {
    userId: options.userId,
    purpose: options.purpose,
    profile: options.profile,
    client,
    hostKeySocket: options.prompt?.hostKeySocket ?? null,
    interactive: !!options.prompt,
    origin: options.origin,
    log: options.log,
    overrides: options.overrides,
  });
  if (outcome.status !== "ready") {
    throw new SshConnectError(outcome);
  }

  let jumpClient: Client | null = null;
  // ssh2 may refuse the config before it takes the stream over.
  const dropTransport = () => {
    const sock = config.sock as Duplex | undefined;
    sock?.on?.("error", () => undefined);
    sock?.destroy?.();
    closeClient(jumpClient);
  };
  const { signal } = options;
  if (options.sock) {
    config.sock = options.sock;
  } else {
    const opening = openSshTransport(host, config, {
      userId: options.userId,
      log: options.log,
      prompt: options.prompt,
      signal,
      ...options.transport,
    }).then((opened) => {
      jumpClient = opened.jumpClient;
      // Too late, nobody waits for it anymore.
      if (signal?.aborted) dropTransport();
    });
    await untilAborted(opening, signal);
  }

  const keyboardInteractive =
    options.keyboardInteractive ??
    (options.prompt
      ? createPromptKeyboardInteractiveHandler(host, options.prompt)
      : createAutoKeyboardInteractiveHandler(host));

  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    closeClient(client);
    closeClient(jumpClient);
  };

  const login = new Promise<void>((resolve, reject) => {
    let settled = false;
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      dispose();
      reject(new Error("SSH connection timeout"));
    }, options.timeoutMs ?? 30000);

    client.on("ready", () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      // A connect policy ended this host's connections mid handshake.
      if (cutSince(host.id, generation)) {
        dispose();
        reject(
          Object.assign(new Error("Access to this host was ended"), {
            code: "access-denied",
          }),
        );
        return;
      }
      resolve();
    });

    client.on("error", (error: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      dispose();
      const authFailed = /All configured authentication methods failed/i.test(
        error.message,
      );
      if (authFailed && provider?.onAuthFailed) {
        try {
          const answer = provider.onAuthFailed(host, env, {
            error,
            retries: 0,
            canRetry: false,
            methodNotAvailable: false,
          });
          if (answer instanceof Promise) {
            void answer.catch(() => undefined);
          } else if (answer?.status === "error") {
            // The provider knows why, so its message beats ssh2's.
            reject(new SshConnectError(answer));
            return;
          }
        } catch {
          // cleanup hooks never mask the connect error
        }
      }
      reject(explainHostKeyError(error));
    });

    client.on("close", () => {
      closeClient(jumpClient);
      // A server that hangs up during the login gives no error of its own.
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(new Error("The server closed the connection"));
    });

    // A server holding the handshake for a browser check (Tailscale SSH
    // check mode) needs a person at a terminal, so fail now instead of
    // waiting for the timeout.
    if (provider?.onBanner) {
      const onBanner = provider.onBanner;
      client.on("banner", (banner: string) => {
        void Promise.resolve()
          .then(() => onBanner(banner, host, env))
          .catch(() => undefined)
          .then((decision) => {
            if (decision?.action !== "hold" || settled) return;
            settled = true;
            clearTimeout(timeout);
            dispose();
            reject(
              new SshConnectError({
                status: "error",
                code: "failed",
                message: CHECK_IN_TERMINAL,
              }),
            );
          });
      });
    }

    client.on("keyboard-interactive", keyboardInteractive);
    try {
      client.connect(config);
    } catch (error) {
      if (!settled) {
        settled = true;
        clearTimeout(timeout);
        dropTransport();
        reject(error);
      }
    }
  });
  try {
    await untilAborted(login, signal);
  } catch (error) {
    if (signal?.aborted) dispose();
    throw error;
  }

  return { client, jumpClient, host, config, dispose };
}
