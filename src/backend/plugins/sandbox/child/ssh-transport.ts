/** A plugin running its own ssh2 client: core keeps the host key check and the route. */
import { type StreamPort } from "../rpc.js";
import type { AgentRelay } from "../agent-relay.js";
import { transportSock } from "./port-stream.js";
import { type AnyFn, endpoint } from "./process.js";
import { sshClient } from "./ssh-client.js";

/** A jump host prompt: only the ask function goes to core. */
export function promptArg(prompt: unknown): { prompt?: { ask: AnyFn } } {
  const ask = (prompt as { ask?: unknown } | null | undefined)?.ask;
  return typeof ask === "function"
    ? {
        prompt: {
          ask: (request: unknown) =>
            (ask as AnyFn).call(prompt as object, request),
        },
      }
    : {};
}

/** Options with only data in them: no clients, sockets or functions. */
function dataOnly(options: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(options)) {
    if (
      value === null ||
      ["string", "number", "boolean"].includes(typeof value)
    ) {
      out[key] = value;
    }
  }
  return out;
}

const SSH2_REFUSAL = /Host denied \(verification failed\)/;

/** Same as core's host key policy: ssh2's refusal error says why. */
function explainRefusal(
  client: { emit: (event: string | symbol, ...args: unknown[]) => boolean },
  message: string,
  code?: string,
): void {
  const emit = client.emit.bind(client);
  client.emit = (event: string | symbol, ...args: unknown[]) => {
    const error = args[0];
    if (
      event === "error" &&
      error instanceof Error &&
      SSH2_REFUSAL.test(error.message)
    ) {
      error.message = message;
      if (code) (error as Error & { code?: string }).code = code;
    }
    return emit(event, ...args);
  };
}

/**
 * The config comes from core without its host verifier; the one put here
 * asks core about each key. It returns nothing, so ssh2 waits for the
 * callback (a returned Promise would count as accepted).
 */
export async function sshPrepare(
  host: unknown,
  options?: Record<string, unknown>,
) {
  const { client, hostKeySocket, log, ...rest } = options ?? {};
  const socketId = (hostKeySocket as { termixSocketId?: unknown } | null)
    ?.termixSocketId;
  const result = (await endpoint.call("ssh.prepare", [
    host,
    {
      ...dataOnly(rest),
      ...(typeof log === "function" ? { log } : {}),
      ...(typeof socketId === "string" ? { hostKeySocket: socketId } : {}),
    },
  ])) as {
    prepared: string;
    config: Record<string, unknown>;
    agent?: AgentRelay;
    outcome: unknown;
    authType: unknown;
    onBanner?: AnyFn;
    onAuthFailed?: AnyFn;
  };
  const config = result.config;
  // The host's ssh agent stays in core; this one asks it for keys and signatures.
  if (result.agent) {
    const { relayedAgent } = await import("../agent-relay.js");
    config.agent = relayedAgent(result.agent);
  }
  const realClient = client as
    | { emit: (event: string | symbol, ...args: unknown[]) => boolean }
    | undefined;
  config.hostVerifier = (key: Buffer, verify: (valid: boolean) => void) => {
    endpoint.call("ssh.verifyHostKey", [result.prepared, key]).then(
      (answer) => {
        const reply = (answer ?? {}) as {
          valid?: boolean;
          message?: string;
          code?: string;
        };
        if (reply.valid !== true && reply.message && realClient) {
          explainRefusal(realClient, reply.message, reply.code);
        }
        verify(reply.valid === true);
      },
      () => verify(false),
    );
  };
  const cert = config.termixCertificate as
    | { privateKey: string; certificate: string; passphrase?: string }
    | undefined;
  delete config.termixCertificate;
  if (cert && realClient) {
    try {
      const { applyCertificateAuth } =
        await import("@termix-ssh/plugin-sdk/ssh-certs");
      await applyCertificateAuth(
        config as never,
        realClient as never,
        cert,
        String(config.username ?? ""),
      );
    } catch (error) {
      // Same as core: fall back to the key alone.
      if (typeof log === "function") {
        void (log as AnyFn)(
          "warning",
          `CA certificate setup failed, falling back to key only: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
  }
  return {
    config,
    outcome: result.outcome,
    authType: result.authType,
    onBanner: result.onBanner,
    onAuthFailed: result.onAuthFailed,
  };
}

/** Core opens the route to the host; the stream becomes config.sock. */
export async function sshOpenTransport(
  host: unknown,
  config: Record<string, unknown>,
  options?: Record<string, unknown>,
) {
  const { log, prompt, ...rest } = options ?? {};
  const result = (await endpoint.call("ssh.openTransport", [
    host,
    { host: config.host, port: config.port },
    {
      ...dataOnly(rest),
      ...(typeof log === "function" ? { log } : {}),
      ...promptArg(prompt),
      ownSock: !!config.sock,
    },
  ])) as {
    via: string;
    jumpClient: { $ssh: string } | null;
    sock: StreamPort | null;
  };
  if (result.sock) {
    (config.sock as { destroy?: () => void } | undefined)?.destroy?.();
    config.sock = transportSock(result.sock, endpoint);
  }
  return {
    via: result.via,
    jumpClient: result.jumpClient ? sshClient(result.jumpClient.$ssh) : null,
  };
}
