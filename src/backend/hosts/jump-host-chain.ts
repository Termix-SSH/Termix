import type { Duplex } from "node:stream";
import { Client as SSHClient } from "ssh2";
import { fileLogger } from "../logging/logger.js";
import { createSocks5Connection } from "../network/socks5-helper.js";
import { getErrorMessage } from "../utils/error-message.js";
import { closeClient } from "./close-client.js";
import { forwardThrough, knock, routeDirect } from "./ssh-dial.js";
import { stripIpv6Brackets } from "./ssh-dns.js";
import { getJumpHostSocks5Config } from "./jump-host-proxy.js";
import { buildConnectConfig } from "./connect/build-connect-config.js";
import { noteTransport, proxyTransport } from "./connect/connection-details.js";
import {
  createAutoKeyboardInteractiveHandler,
  createPromptKeyboardInteractiveHandler,
} from "./connect/keyboard-interactive.js";
import type {
  MutableConnectConfig,
  SshConnectHost,
  SshPromptChannel,
} from "./connect/types.js";
import { resolveHostById } from "./host-resolver.js";
import { lentJumpHosts, type JumpTarget } from "./lent-jump-hosts.js";
import { explainHostKeyError } from "./unsupported-key.js";

type JumpHostConfig = {
  id: number;
  ip: string;
  port: number;
  username: string;
  password?: string;
  key?: string;
  keyPassword?: string;
  keyType?: string;
  authType?: string;
  credentialId?: number;
  useSocks5?: boolean | null;
  socks5Host?: string | null;
  socks5Port?: number | null;
  socks5Username?: string | null;
  socks5Password?: string | null;
  socks5ProxyChain?: string | import("../../types/index.js").ProxyNode[] | null;
  [key: string]: unknown;
};

async function resolveJumpHost(
  hostId: number,
  userId: string,
): Promise<JumpHostConfig | null> {
  try {
    return (await resolveHostById(
      hostId,
      userId,
    )) as unknown as JumpHostConfig | null;
  } catch (error) {
    fileLogger.error("Failed to resolve jump host", error, {
      operation: "resolve_jump_host",
      hostId,
      userId,
    });
    return null;
  }
}

/** Logins saved with a host. Signing in as yourself is not lent to others. */
const SAVED_LOGINS = new Set(["password", "key", "credential", "agent"]);

const ASK_OWNER = "Ask the owner of this host to check it.";

class JumpHostChainError extends Error {
  constructor(
    message: string,
    readonly hopIndex: number,
    readonly totalHops: number,
    /** "missing-secret" when the hop has no password or key saved. */
    readonly code?: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "JumpHostChainError";
  }
}

interface ResolvedHop {
  host: JumpHostConfig;
  /** Whose hop it is, when the person connecting may not see it. */
  lentBy?: string;
}

interface Hop extends ResolvedHop {
  index: number;
  total: number;
  client: SSHClient;
  prompt?: SshPromptChannel;
  /** True once the chain was closed, so nothing more is opened for it. */
  isClosed: () => boolean;
}

/** The first hop is reached from here: through its proxy, or directly. */
async function routeFirstHop(
  host: JumpHostConfig,
  config: MutableConnectConfig,
): Promise<void> {
  const target = {
    id: host.id,
    ip: host.ip,
    port: host.port || 22,
    knocks: host.portKnockSequence,
  };
  const proxy = getJumpHostSocks5Config(host);
  if (!proxy) {
    const { sshOptions } = host as unknown as SshConnectHost;
    return routeDirect(config, { ...target, family: sshOptions?.ipFamily });
  }
  await knock(target);
  let socket: Awaited<ReturnType<typeof createSocks5Connection>>;
  try {
    socket = await createSocks5Connection(
      stripIpv6Brackets(host.ip),
      target.port,
      proxy,
    );
  } catch (error) {
    throw new Error("Proxy connection failed: " + getErrorMessage(error), {
      cause: error,
    });
  }
  if (socket) {
    noteTransport(socket, proxyTransport(proxy));
    config.sock = socket;
  }
}

/** Says which jump host is asking. */
function hopPrompt(
  prompt: SshPromptChannel,
  { host, index, total }: Hop,
): SshPromptChannel {
  const label = `Jump host ${index + 1}/${total} (${host.ip}): `;
  return {
    ...prompt,
    ask: (request) =>
      prompt.ask(
        request.kind === "browser"
          ? { ...request, instructions: label + request.instructions }
          : { ...request, prompt: label + request.prompt },
      ),
  };
}

function signInToHop(
  hop: Hop,
  config: MutableConnectConfig,
  readyTimeoutMs: number,
): Promise<void> {
  const { client, host, index, total } = hop;
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error("Timed out waiting for the login")),
      readyTimeoutMs + 5000,
    );
    client.on("ready", () => {
      clearTimeout(timeout);
      resolve();
    });
    client.on("error", (error) => {
      clearTimeout(timeout);
      fileLogger.error(
        `Jump host ${index + 1}/${total} connection failed`,
        error,
        {
          operation: "jump_host_connect",
          hostId: host.id,
          ip: host.ip,
          hopIndex: index,
          totalHops: total,
        },
      );
      reject(explainHostKeyError(error));
    });
    client.once("close", () => {
      clearTimeout(timeout);
      reject(new Error("Jump host connection closed"));
    });
    const target = host as unknown as SshConnectHost;
    client.on(
      "keyboard-interactive",
      hop.prompt
        ? createPromptKeyboardInteractiveHandler(
            target,
            hopPrompt(hop.prompt, hop),
          )
        : createAutoKeyboardInteractiveHandler(target),
    );
    try {
      client.connect(config);
    } catch (error) {
      clearTimeout(timeout);
      (config.sock as Duplex | undefined)?.destroy();
      reject(error);
    }
  });
}

/** Every jump host with a login, before the first one is dialed. */
async function resolveHops(
  jumpHosts: Array<{ hostId: number }>,
  userId: string,
  target?: JumpTarget,
): Promise<ResolvedHop[]> {
  const total = jumpHosts.length;
  const hops: ResolvedHop[] = [];
  let lent: Awaited<ReturnType<typeof lentJumpHosts>> | undefined;
  for (const [index, { hostId }] of jumpHosts.entries()) {
    const own = await resolveJumpHost(hostId, userId);
    if (own) {
      hops.push({ host: own });
      continue;
    }
    if (target) lent ??= await lentJumpHosts(target, userId);
    const host = lent?.hostIds.has(hostId)
      ? await resolveJumpHost(hostId, lent.ownerId)
      : null;
    if (!host || !SAVED_LOGINS.has(host.authType ?? "password")) {
      fileLogger.error(`Jump host ${index + 1} not found`, undefined, {
        operation: "jump_host_chain",
        hostId,
        hopIndex: index,
        totalHops: total,
      });
      throw new JumpHostChainError(
        `Jump host ${index + 1} of ${total} was not found, or you can't use it`,
        index,
        total,
      );
    }
    hops.push({ host, lentBy: lent?.ownerId });
  }
  return hops;
}

async function connectHop(
  hop: Hop,
  userId: string,
  previous: SSHClient | null,
): Promise<void> {
  const { host, client } = hop;
  // A prompt names the host, and the answer is the owner's to give.
  const prompt = hop.lentBy ? undefined : hop.prompt;
  // Each hop goes through the same pipeline as the target, so hops get
  // every auth type, not just password, key and agent.
  const { config, outcome } = await buildConnectConfig(
    host as unknown as SshConnectHost,
    {
      userId: hop.lentBy ?? userId,
      purpose: "jump-host",
      profile: "jump",
      client,
      interactive: !!prompt,
      hostKeySocket: prompt?.hostKeySocket ?? null,
    },
  );
  if (outcome.status !== "ready") {
    throw new JumpHostChainError(
      `Jump host ${hop.index + 1}/${hop.total}: ${outcome.message}`,
      hop.index,
      hop.total,
      outcome.status === "error" ? outcome.code : undefined,
    );
  }
  // A person may be reading the host key question.
  config.readyTimeout = prompt?.hostKeySocket ? 120000 : 60000;
  if (previous) {
    config.sock = await forwardThrough(previous, host.ip, host.port || 22);
  } else {
    await routeFirstHop(host, config);
  }
  if (hop.isClosed()) {
    (config.sock as Duplex | undefined)?.destroy();
    throw new Error("Jump host connection closed");
  }
  await signInToHop({ ...hop, prompt }, config, config.readyTimeout);
}

function hopError(
  { index, total, lentBy }: Hop,
  error: unknown,
): JumpHostChainError {
  // The reason can hold the address or the login of a host they may not see.
  if (lentBy) {
    return new JumpHostChainError(
      `Could not connect through jump host ${index + 1} of ${total}. ${ASK_OWNER}`,
      index,
      total,
    );
  }
  if (error instanceof JumpHostChainError) return error;
  return new JumpHostChainError(
    `Jump host ${index + 1}/${total}: ${getErrorMessage(error, "Connection failed")}`,
    index,
    total,
    (error as { code?: string } | null)?.code,
    { cause: error },
  );
}

/**
 * Signs in to each jump host through the one before it and resolves to the
 * last one. Closing any of them closes the whole chain. With a target, hops
 * its owner did not share are opened with the owner's login.
 */
export async function createJumpHostChain(
  jumpHosts: Array<{ hostId: number }>,
  userId: string,
  prompt?: SshPromptChannel,
  signal?: AbortSignal,
  target?: JumpTarget,
): Promise<SSHClient | null> {
  if (!jumpHosts || jumpHosts.length === 0) return null;
  const total = jumpHosts.length;

  const hosts = await resolveHops(jumpHosts, userId, target);

  const clients: SSHClient[] = [];
  let closed = false;
  const closeChain = () => {
    if (closed) return;
    closed = true;
    for (const client of clients) closeClient(client);
  };
  signal?.throwIfAborted();
  signal?.addEventListener("abort", closeChain, { once: true });

  for (const [index, { host, lentBy }] of hosts.entries()) {
    const client = new SSHClient();
    const hop: Hop = {
      host,
      lentBy,
      index,
      total,
      client,
      prompt,
      isClosed: () => closed,
    };
    const previous = clients.at(-1) ?? null;
    clients.push(client);
    client.once("close", closeChain);
    try {
      await connectHop(hop, userId, previous);
      if (closed) throw new Error("Jump host connection closed");
    } catch (error) {
      closeChain();
      closeClient(client);
      if (lentBy) {
        fileLogger.error("A lent jump host did not connect", error, {
          operation: "jump_host_connect",
          hostId: host.id,
        });
      }
      throw hopError(hop, error);
    }
  }
  signal?.removeEventListener("abort", closeChain);
  return clients[total - 1];
}
