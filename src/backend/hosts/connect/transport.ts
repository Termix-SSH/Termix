/**
 * How the bytes get to a host: a transport a plugin provides, else port
 * knocking, a jump host chain or a SOCKS5 proxy, in that order. Sets config.sock and
 * returns the jump client so the caller can close it with the connection.
 */

import type { Client } from "ssh2";
import { getErrorMessage } from "../../utils/error-message.js";
import {
  createSocks5Connection,
  type SOCKS5Config,
} from "../../network/socks5-helper.js";
import type { ProxyNode } from "../../../types/index.js";
import { createJumpHostChain } from "../jump-host-chain.js";
import { openProvidedTransport } from "./transport-providers.js";
import { closeClient } from "../close-client.js";
import { forwardThrough, knock, routeDirect } from "../ssh-dial.js";
import { stripIpv6Brackets } from "../ssh-dns.js";
import { noteTransport, proxyTransport } from "./connection-details.js";
import type {
  MutableConnectConfig,
  SshAuthLog,
  SshConnectHost,
  SshPromptChannel,
} from "./types.js";

export function getHostSocks5Config(host: SshConnectHost): SOCKS5Config | null {
  const chain = Array.isArray(host.socks5ProxyChain)
    ? (host.socks5ProxyChain as ProxyNode[])
    : [];
  if (!host.useSocks5 || (!host.socks5Host && chain.length === 0)) return null;
  return {
    useSocks5: host.useSocks5,
    socks5Host: host.socks5Host ?? undefined,
    socks5Port: host.socks5Port ?? undefined,
    socks5Username: host.socks5Username ?? undefined,
    socks5Password: host.socks5Password ?? undefined,
    socks5ProxyChain: chain,
  };
}

class SshTransportError extends Error {
  constructor(
    message: string,
    readonly stage: "jump-host" | "jump-forward" | "proxy",
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "SshTransportError";
  }
}

export interface OpenTransportOptions {
  /** Who connects. The host's own userId names its owner on a shared host. */
  userId?: string;
  /** For a caller that gets the jump client itself: only the user's own hops. */
  ownJumpHostsOnly?: boolean;
  prompt?: SshPromptChannel;
  /** Knock before connecting when the host has a sequence. Default true. */
  portKnock?: boolean;
  /** Resolve DNS up front for a direct connection. Default true. */
  resolveDns?: boolean;
  /** Looked up already, for a direct connection, in the order to try. */
  addresses?: string[];
  log?: SshAuthLog;
  /** Closes the jump hosts opened so far when it fires. */
  signal?: AbortSignal;
}

interface OpenedTransport {
  jumpClient: Client | null;
  via: "direct" | "proxy" | "jump" | "provided";
}

async function openThroughJumpHosts(
  host: SshConnectHost,
  config: MutableConnectConfig,
  userId: string,
  { prompt, signal, ownJumpHostsOnly }: OpenTransportOptions,
): Promise<OpenedTransport> {
  const jumpClient = await createJumpHostChain(
    host.jumpHosts ?? [],
    userId,
    prompt,
    signal,
    ownJumpHostsOnly
      ? undefined
      : { hostId: host.id, ip: host.ip, port: host.port || 22 },
  );
  if (!jumpClient) {
    throw new SshTransportError(
      "Failed to connect through jump hosts",
      "jump-host",
    );
  }
  // Ends the wait for the forward too.
  const drop = () => closeClient(jumpClient);
  if (signal?.aborted) drop();
  signal?.addEventListener("abort", drop, { once: true });
  try {
    config.sock = await forwardThrough(jumpClient, host.ip, host.port || 22);
  } catch (error) {
    drop();
    throw new SshTransportError(
      "Failed to forward through jump host: " + getErrorMessage(error),
      "jump-forward",
      { cause: error },
    );
  } finally {
    signal?.removeEventListener("abort", drop);
  }
  return { jumpClient, via: "jump" };
}

async function openThroughProxy(
  host: SshConnectHost,
  config: MutableConnectConfig,
  proxyConfig: SOCKS5Config,
): Promise<boolean> {
  try {
    const socket = await createSocks5Connection(
      stripIpv6Brackets(host.ip),
      host.port || 22,
      proxyConfig,
    );
    if (!socket) return false;
    noteTransport(socket, proxyTransport(proxyConfig));
    config.sock = socket;
    return true;
  } catch (error) {
    throw new SshTransportError(
      "Proxy connection failed: " + getErrorMessage(error),
      "proxy",
      { cause: error },
    );
  }
}

export async function openSshTransport(
  host: SshConnectHost,
  config: MutableConnectConfig,
  options: OpenTransportOptions = {},
): Promise<OpenedTransport> {
  const provided = await openProvidedTransport({
    id: host.id,
    ip: host.ip,
    port: host.port || 22,
    userId: host.userId ?? null,
    syncId: host.syncId ?? null,
    connectionOrigin: host.connectionOrigin ?? null,
    localOnly: Boolean(host.localOnly),
  });
  if (provided) {
    noteTransport(provided, { kind: "provided" });
    config.sock = provided;
    return { jumpClient: null, via: "provided" };
  }

  const target = {
    id: host.id,
    ip: host.ip,
    port: host.port || 22,
    knocks: options.portKnock === false ? null : host.portKnockSequence,
  };
  const jumpUserId = options.userId || host.userId || "";
  if (host.jumpHosts && host.jumpHosts.length > 0 && jumpUserId) {
    await knock(target);
    return openThroughJumpHosts(host, config, jumpUserId, options);
  }

  const proxyConfig = getHostSocks5Config(host);
  if (proxyConfig) {
    await knock(target);
    if (await openThroughProxy(host, config, proxyConfig)) {
      return { jumpClient: null, via: "proxy" };
    }
  }

  await routeDirect(config, {
    ...target,
    family: host.sshOptions?.ipFamily,
    addresses: options.addresses,
    resolveDns: options.resolveDns,
  });
  return { jumpClient: null, via: "direct" };
}
