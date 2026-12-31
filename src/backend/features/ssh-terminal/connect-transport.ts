import type { Client as SSHClientType } from "ssh2";
import { getErrorMessage } from "../../utils/error-message.js";
import { isRetriableDnsError } from "../../hosts/ssh-dns.js";
import { closeClient } from "../../hosts/close-client.js";
import { plainError } from "./connect-events.js";
import {
  createCloudflareTunnelStream,
  normalizeCloudflareEndpoint,
} from "./cloudflare-tunnel.js";
import {
  askQuestion,
  failAttempt,
  isCurrent,
  restartConnectTimer,
} from "./connection-state.js";
import { ANSWER_TIMEOUT_MS } from "./keyboard-prompt.js";
import type { PluginSshPromptChannel } from "../../plugins/sdk/backend.js";
import type {
  ConnectAttempt,
  TerminalConnection,
} from "./terminal-connection.js";

/**
 * A jump host asking for a code or input uses the same messages as the
 * target host, answered through totp_response and password_response.
 */
function jumpHostPrompts(
  c: TerminalConnection,
  a: ConnectAttempt,
): PluginSshPromptChannel & { hostKeySocket: TerminalConnection["ws"] } {
  return {
    // A jump host nobody trusted yet asks here too.
    hostKeySocket: c.ws,
    ask: (request) =>
      new Promise((resolve) => {
        if (
          (request.kind !== "totp" && request.kind !== "input") ||
          !isCurrent(c, a)
        ) {
          resolve(null);
          return;
        }
        clearTimeout(a.connectionTimeout);
        if (request.kind === "input") {
          c.ws.send(
            JSON.stringify({
              type: "password_required",
              prompt: request.prompt,
              echo: request.echo,
              isPush: request.isPush,
            }),
          );
        } else {
          a.sendLog("auth", "info", "Jump host TOTP verification required");
          c.ws.send(
            JSON.stringify({
              type: request.retry ? "totp_retry" : "totp_required",
              prompt: request.prompt,
            }),
          );
        }
        askQuestion(
          c,
          {
            answer: (text) => {
              restartConnectTimer(a);
              resolve(text);
            },
            cancel: () => resolve(null),
          },
          ANSWER_TIMEOUT_MS,
          () =>
            failAttempt(c, a, {
              type: "error",
              message: "Password verification timeout. Please reconnect.",
            }),
        );
      }),
  };
}

/** Every address of the host refused or stayed silent. */
function isDialError(error: unknown): boolean {
  return (error as { syscall?: unknown } | null)?.syscall === "connect";
}

/** Opens what the SSH connection runs over. False when the attempt is over. */
export async function openTransport(
  c: TerminalConnection,
  a: ConnectAttempt,
): Promise<boolean> {
  // Core may have opened a stream that ssh2 never gets. Close it and
  // ignore its late error, or the error would crash the process.
  a.dropTransport = () => {
    const sock = a.connectConfig.sock as
      | {
          on?: (event: "error", listener: () => void) => unknown;
          destroy?: () => void;
        }
      | undefined;
    sock?.on?.("error", () => {});
    sock?.destroy?.();
    closeClient(a.jumpClient);
  };

  let via: string;
  try {
    if (a.tunnel.enabled) await openCloudflareTunnel(c, a);
    const transport = await c.ctx.ssh.openTransport(a.target, a.connectConfig, {
      // Resolved above, or deliberately left to the jump host.
      resolveDns: false,
      addresses: a.addresses,
      log: (level, message) => a.sendLog("handshake", level, message),
      prompt: jumpHostPrompts(c, a),
    });
    a.jumpClient = transport.jumpClient as SSHClientType | null;
    via = transport.via;
    a.dialed = via === "direct" && !a.tunnel.enabled;
  } catch (error) {
    a.dropTransport();
    if (!isCurrent(c, a)) return false;
    c.sshLogger.error("SSH transport failed", error, {
      operation: "ssh_transport",
      hostId: a.id,
      ip: a.ip,
      port: a.port,
      cloudflareTunnel: a.tunnel.enabled,
    });
    failAttempt(c, a, {
      type: "error",
      message:
        error instanceof Error && error.name === "JumpHostChainError"
          ? `Failed to connect through jump hosts: ${error.message}`
          : isDialError(error)
            ? plainError(getErrorMessage(error), a.ip)
            : getErrorMessage(error),
    });
    return false;
  }
  if (!isCurrent(c, a)) {
    a.dropTransport();
    return false;
  }

  if (a.dnsFailure && via === "direct") {
    failForDns(c, a, a.dnsFailure);
    return false;
  }

  a.sendLog("handshake", "info", startMessage(a, via));
  a.sendLog("auth", "info", `Authenticating as ${a.username}`);
  c.sshLogger.info("Initiating SSH connection", {
    operation: "terminal_ssh_connect_attempt",
    userId: c.userId,
    hostId: a.id,
    ip: a.ip,
    port: a.port,
    username: a.username,
    authType: a.resolvedCredentials.authType,
    via: a.tunnel.enabled ? "cloudflare_tunnel" : via,
  });
  return true;
}

function startMessage(a: ConnectAttempt, via: string): string {
  if (a.tunnel.enabled) return "Starting SSH session over Cloudflare Tunnel";
  if (via === "proxy") return "Starting SSH session (via proxy)";
  if (via !== "jump") return "Starting SSH session";
  const { useSocks5, socks5Host, socks5ProxyChain } = a.target;
  const viaProxy =
    !!useSocks5 &&
    (!!socks5Host ||
      (Array.isArray(socks5ProxyChain) && socks5ProxyChain.length > 0));
  return `Starting SSH session through jump host${viaProxy ? " (via proxy)" : ""}`;
}

async function openCloudflareTunnel(
  c: TerminalConnection,
  a: ConnectAttempt,
): Promise<void> {
  if (c.deps.cloudflareClaims?.(a.target.id)) {
    a.sendLog(
      "handshake",
      "info",
      "Connecting through the host's Cloudflare Zero Trust Tunnel",
    );
    return;
  }
  const { hostname, port } = normalizeCloudflareEndpoint(
    a.tunnel.hostname || a.ip,
    a.tunnel.port || 443,
  );
  a.sendLog(
    "handshake",
    "info",
    `Connecting to Cloudflare Zero Trust Tunnel for ${hostname}:${port}`,
  );
  a.connectConfig.sock = await createCloudflareTunnelStream({
    hostname,
    port,
    clientId: a.tunnel.clientId,
    clientSecret: a.tunnel.clientSecret,
    log: (level, message) => a.sendLog("handshake", level, message),
  });
}

function failForDns(
  c: TerminalConnection,
  a: ConnectAttempt,
  error: unknown,
): void {
  const transient = isRetriableDnsError(error);
  c.sshLogger.error("SSH hostname resolution failed", error, {
    operation: "terminal_dns_resolve",
    hostId: a.id,
    ip: a.ip,
    port: a.port,
    transient,
  });
  a.sendLog(
    "dns",
    "error",
    `DNS resolution failed for ${a.ip}: ${getErrorMessage(error)}`,
  );
  failAttempt(c, a, {
    type: "error",
    message: transient
      ? "SSH error: DNS lookup temporarily failed. Check the Docker/container DNS configuration or try again."
      : "SSH error: Could not resolve hostname from the Termix server container.",
  });
}
