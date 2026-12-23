import { WebSocket } from "ws";
import { type Client as SSHClientType } from "ssh2";
import { getErrorMessage } from "../../utils/error-message.js";
import { isRetriableDnsError } from "../../hosts/ssh-dns.js";
import {
  createCloudflareTunnelStream,
  normalizeCloudflareEndpoint,
} from "./cloudflare-tunnel.js";
import { cleanupAuthState } from "./socket-auth.js";

import type {
  ConnectAttempt,
  TerminalConnection,
} from "./terminal-connection.js";

export async function openTransportAndConnect(
  c: TerminalConnection,
  a: ConnectAttempt,
): Promise<boolean> {
  a.proxyChain = Array.isArray(a.connectTarget.socks5ProxyChain)
    ? a.connectTarget.socks5ProxyChain
    : [];
  a.viaProxy =
    !!a.connectTarget.useSocks5 &&
    (!!a.connectTarget.socks5Host || a.proxyChain.length > 0);

  // A jump host asking for TOTP or input uses the same messages as the
  // target host, answered through totp_response / password_response.
  a.jumpHostPrompt = {
    ask: (request) =>
      new Promise((resolve) => {
        if (
          (request.kind !== "totp" && request.kind !== "input") ||
          c.ws.readyState !== WebSocket.OPEN
        ) {
          resolve(null);
          return;
        }
        if (c.totpTimeout) clearTimeout(c.totpTimeout);
        c.totpTimeout = setTimeout(() => {
          c.keyboardInteractiveFinish = null;
          c.totpPromptSent = false;
          resolve(null);
        }, 180000);
        c.keyboardInteractiveFinish = (answers) =>
          resolve((answers[0] ?? "").trim());
        if (request.kind === "totp") {
          c.totpPromptSent = true;
          a.sendLog("auth", "info", "Jump host TOTP verification required");
          c.ws.send(
            JSON.stringify(
              request.retry
                ? { type: "totp_retry" }
                : { type: "totp_required", prompt: request.prompt },
            ),
          );
        } else {
          c.ws.send(
            JSON.stringify({
              type: "password_required",
              prompt: request.prompt,
              echo: request.echo,
              isPush: request.isPush,
            }),
          );
        }
      }),
  };

  try {
    if (
      a.cloudflareTunnelEnabled &&
      c.deps.cloudflareClaims?.(a.connectTarget.id)
    ) {
      a.sendLog(
        "handshake",
        "info",
        "Connecting through the host's Cloudflare Zero Trust Tunnel",
      );
    } else if (a.cloudflareTunnelEnabled) {
      const cfEndpoint = normalizeCloudflareEndpoint(
        a.cfTunnelHostname || a.ip,
        a.cfTunnelPort || 443,
      );
      a.sendLog(
        "handshake",
        "info",
        `Connecting to Cloudflare Zero Trust Tunnel for ${cfEndpoint.hostname}:${cfEndpoint.port}`,
      );
      const cfStream = await createCloudflareTunnelStream({
        hostname: cfEndpoint.hostname,
        port: cfEndpoint.port,
        clientId: a.cfTunnelClientId,
        clientSecret: a.cfTunnelClientSecret,
        log: (level, message) => a.sendLog("handshake", level, message),
      });
      a.connectConfig.sock = cfStream;
    }

    a.transport = await c.ctx.ssh.openTransport(
      a.connectTarget,
      a.connectConfig,
      {
        // Resolved above, or deliberately left to the jump host.
        resolveDns: false,
        log: (level, message) => a.sendLog("handshake", level, message),
        prompt: a.jumpHostPrompt,
      },
    );
  } catch (error) {
    c.sshLogger.error("SSH transport failed", error, {
      operation: "ssh_transport",
      hostId: a.id,
      ip: a.ip,
      port: a.port,
      cloudflareTunnel: a.cloudflareTunnelEnabled,
    });
    c.ws.send(
      JSON.stringify({
        type: "error",
        message:
          error instanceof Error && error.name === "JumpHostChainError"
            ? `Failed to connect through jump hosts: ${error.message}`
            : getErrorMessage(error),
      }),
    );
    if (c.currentSessionId) {
      c.sessionManager.destroySession(c.currentSessionId);
      c.currentSessionId = null;
    }
    cleanupAuthState(c, a.connectionTimeout);
    return false;
  }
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
    (a.transport.jumpClient as SSHClientType | null)?.end();
  };
  if (a.dnsFailure && a.transport.via === "direct") {
    const error = a.dnsFailure;
    a.dropTransport();
    c.sshLogger.error("SSH hostname resolution failed", error, {
      operation: "terminal_dns_resolve",
      hostId: a.id,
      ip: a.ip,
      port: a.port,
      transient: isRetriableDnsError(error),
    });
    a.sendLog(
      "dns",
      "error",
      `DNS resolution failed for ${a.ip}: ${getErrorMessage(error)}`,
    );
    c.ws.send(
      JSON.stringify({
        type: "error",
        message: isRetriableDnsError(error)
          ? "SSH error: DNS lookup temporarily failed. Check the Docker/container DNS configuration or try again."
          : "SSH error: Could not resolve hostname from the Termix server container.",
      }),
    );
    if (c.currentSessionId) {
      c.sessionManager.destroySession(c.currentSessionId);
      c.currentSessionId = null;
    }
    cleanupAuthState(c, a.connectionTimeout);
    return false;
  }
  if (c.ws.readyState !== WebSocket.OPEN) {
    a.dropTransport();
    clearTimeout(a.connectionTimeout);
    return false;
  }
  c.lastJumpClient = a.transport.jumpClient as SSHClientType | null;

  a.viaType = a.cloudflareTunnelEnabled ? "cloudflare_tunnel" : a.transport.via;

  a.sendLog(
    "handshake",
    "info",
    a.cloudflareTunnelEnabled
      ? "Starting SSH session over Cloudflare Tunnel"
      : a.transport.via === "jump"
        ? "Starting SSH session through jump host" +
          (a.viaProxy ? " (via proxy)" : "")
        : a.transport.via === "proxy"
          ? "Starting SSH session (via proxy)"
          : "Starting SSH session",
  );
  a.sendLog("auth", "info", `Authenticating as ${a.username}`);
  c.sshLogger.info("Initiating SSH connection", {
    operation: "terminal_ssh_connect_attempt",
    sessionId: c.sessionId,
    userId: c.userId,
    hostId: a.id,
    ip: a.ip,
    port: a.port,
    username: a.username,
    authType: a.resolvedCredentials.authType,
    via: a.viaType,
  });
  return true;
}
