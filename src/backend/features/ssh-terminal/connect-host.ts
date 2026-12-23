import { isAskUsername, isValidLoginName } from "../shared/ask-username.js";
import { resolveServerJumpHosts } from "./helpers.js";
import { getErrorMessage } from "../../utils/error-message.js";
import {
  hostAddressMismatch,
  HOST_ADDRESS_MISMATCH_MESSAGE,
  HOST_NOT_ON_THIS_SERVER_MESSAGE,
  HOST_LOGIN_REQUIRED_MESSAGE,
  resolveServerHostId,
} from "../shared/host-identity.js";
import { resolveHostForSshConnect } from "../../hosts/ssh-dns.js";
import { ADMIN_KEYS, HOST_KEYS } from "./settings.js";
import { parseDisplay } from "../shared/x11.js";
import {
  normalizeCloudflareEndpoint,
  resolveTunnelSettings,
} from "./cloudflare-tunnel.js";
import { cleanupAuthState } from "./socket-auth.js";

import type {
  ConnectAttempt,
  TerminalConnection,
} from "./terminal-connection.js";

export async function resolveAttemptCredentials(
  c: TerminalConnection,
  a: ConnectAttempt,
): Promise<boolean> {
  if (a.resolvedHostData && isAskUsername(a.resolvedHostData.username)) {
    const typed = String(a.clientUsername ?? "").trim();
    if (!isValidLoginName(typed)) {
      c.ws.send(
        JSON.stringify({
          type: "error",
          message: "Type the username to log in as",
        }),
      );
      cleanupAuthState(c, a.connectionTimeout);
      return false;
    }
    a.resolvedHostData = { ...a.resolvedHostData, username: typed };
    a.username = typed;
  }

  // Resolve credentials server-side when frontend doesn't provide them
  a.resolvedCredentials = {
    username: a.username,
    password: a.password,
    key: a.key,
    keyPassword: a.keyPassword,
    keyType: a.keyType,
    authType: a.authType,
    certPublicKey: undefined as string | undefined,
  };
  a.authMethodNotAvailable = false;
  if (a.id && c.userId && !a.password && !a.key) {
    try {
      if (a.resolvedHostData) {
        a.ip = a.resolvedHostData.ip || a.ip;
        a.port = a.resolvedHostData.port || a.port;
        a.username = a.resolvedHostData.username || a.username;
        a.resolvedCredentials = {
          username: a.resolvedHostData.username || a.username,
          password: a.resolvedHostData.password,
          key: a.resolvedHostData.key,
          keyPassword: a.keyPassword || a.resolvedHostData.keyPassword,
          keyType: a.resolvedHostData.keyType,
          authType: a.resolvedHostData.authType,
          certPublicKey: a.resolvedHostData.certPublicKey as string | undefined,
        };
        a.sendLog(
          "auth",
          "info",
          "Credentials resolved from server-side host data",
        );
      }
    } catch (error) {
      c.sshLogger.warn(`Failed to resolve host credentials for ${a.id}`, {
        operation: "ssh_credentials",
        hostId: a.id,
        error: getErrorMessage(error),
      });
    }
  } else if (a.credentialId && a.id && c.userId) {
    try {
      if (a.resolvedHostData) {
        a.ip = a.resolvedHostData.ip || a.ip;
        a.port = a.resolvedHostData.port || a.port;
        a.username = a.resolvedHostData.username || a.username;
        a.resolvedCredentials = {
          username: a.resolvedHostData.username || a.username,
          password: a.resolvedHostData.password,
          key: a.resolvedHostData.key,
          // Preserve user-supplied keyPassword (e.g. from passphrase dialog) over the empty DB value
          keyPassword: a.keyPassword || a.resolvedHostData.keyPassword,
          keyType: a.resolvedHostData.keyType,
          authType: a.resolvedHostData.authType,
          certPublicKey: a.resolvedHostData.certPublicKey as string | undefined,
        };
      }
    } catch (error) {
      c.sshLogger.warn(`Failed to resolve credentials for host ${a.id}`, {
        operation: "ssh_credentials",
        hostId: a.id,
        credentialId: a.credentialId,
        error: getErrorMessage(error),
      });
    }
  }

  if (a.hostConfig.passwordFallbackOnly && a.resolvedCredentials.password) {
    a.resolvedCredentials = {
      ...a.resolvedCredentials,
      key: undefined,
      keyPassword: undefined,
      keyType: undefined,
      certPublicKey: undefined,
      authType: "password",
    };
  }

  a.connectsViaJumpHosts = !!(
    a.hostConfig.jumpHosts &&
    a.hostConfig.jumpHosts.length > 0 &&
    a.hostConfig.userId
  );

  a.connectHost = a.ip;
  a.dnsFailure = null;
  if (a.connectsViaJumpHosts) {
    // The target is only reachable through the jump host's network (e.g. a
    // VPN-only address), so DNS must be resolved there, not on this host.
    a.sendLog(
      "dns",
      "info",
      `Skipping local address resolution of ${a.ip} (resolved by jump host)`,
    );
  } else if (a.cloudflareTunnelEnabled) {
    const cfEndpoint = normalizeCloudflareEndpoint(
      a.cfTunnelHostname || a.ip,
      a.cfTunnelPort || 443,
    );
    a.sendLog(
      "dns",
      "info",
      `Routing connection through Cloudflare Tunnel (${cfEndpoint.hostname})`,
    );
  } else {
    a.sendLog("dns", "info", `Starting address resolution of ${a.ip}`);
    try {
      const resolution = await resolveHostForSshConnect(
        a.ip,
        a.hostConfig.sshOptions?.ipFamily,
      );
      a.connectHost = resolution.host;
      if (resolution.resolvedAddress && resolution.resolvedAddress !== a.ip) {
        a.sendLog(
          "dns",
          "success",
          `Resolved ${a.ip} to ${resolution.resolvedAddress}`,
          { attempts: resolution.attempts },
        );
      }
    } catch (error) {
      // A transport provider (like a relay through the linked server) may
      // still reach the host, so the error only counts on a direct connect.
      a.dnsFailure = error;
      a.sendLog(
        "dns",
        "info",
        `Could not resolve ${a.ip} here, checking for a relay`,
      );
    }
  }
  if (!a.cloudflareTunnelEnabled) {
    a.sendLog("tcp", "info", `Connecting to ${a.ip} port ${a.port}`);
  } else {
    const cfEndpoint = normalizeCloudflareEndpoint(
      a.cfTunnelHostname || a.ip,
      a.cfTunnelPort || 443,
    );
    a.sendLog(
      "tcp",
      "info",
      `Connecting via Cloudflare Tunnel to ${cfEndpoint.hostname}:${cfEndpoint.port}`,
    );
  }
  return true;
}

export async function loadServerHost(
  c: TerminalConnection,
  a: ConnectAttempt,
): Promise<boolean> {
  if (a.id && c.userId) {
    try {
      // Prefer the sync identity. A numeric id belongs to whichever database
      // produced it, so on a sync server it names a different host than the
      // desktop app meant; syncId is the same string on both sides.
      a.resolvedHostData = (await c.ctx.ssh.resolveHost(a.id, {
        syncId: a.hostSyncId,
        allowMissingLogin: true,
      })) as typeof a.resolvedHostData | null;

      if (a.resolvedHostData?.loginRequired === true) {
        c.ws.send(
          JSON.stringify({
            type: "error",
            message: HOST_LOGIN_REQUIRED_MESSAGE,
          }),
        );
        cleanupAuthState(c, a.connectionTimeout);
        return false;
      }

      if (a.hostSyncId && !a.resolvedHostData) {
        c.sshLogger.error(
          "Refusing to connect: host is not known to this server",
          undefined,
          {
            operation: "ssh_connect_host_sync_id_unknown",
            hostId: a.id,
            userId: c.userId,
          },
        );
        c.ws.send(
          JSON.stringify({
            type: "error",
            message: HOST_NOT_ON_THIS_SERVER_MESSAGE,
          }),
        );
        cleanupAuthState(c, a.connectionTimeout);
        return false;
      }

      // Older clients send only the numeric id, which cannot be trusted to
      // mean the same host here. Everything below is taken from the row it
      // lands on -- the address, the credentials, the jump hosts, the stored
      // host key -- so compare the address before using any of it.
      if (
        !a.hostSyncId &&
        hostAddressMismatch(a.clientIp, a.resolvedHostData?.ip)
      ) {
        c.sshLogger.error(
          "Refusing to connect: host id resolves to a different address here",
          undefined,
          {
            operation: "ssh_connect_host_id_mismatch",
            hostId: a.id,
            userId: c.userId,
            clientIp: a.clientIp,
            resolvedIp: a.resolvedHostData?.ip,
          },
        );
        c.ws.send(
          JSON.stringify({
            type: "error",
            message: HOST_ADDRESS_MISMATCH_MESSAGE,
          }),
        );
        cleanupAuthState(c, a.connectionTimeout);
        return false;
      }

      if (a.resolvedHostData) {
        const resolvedJumpHosts = resolveServerJumpHosts(
          a.hostConfig.jumpHosts,
          a.resolvedHostData.jumpHosts,
          a.hostSyncId,
        );
        if (resolvedJumpHosts !== a.hostConfig.jumpHosts) {
          a.hostConfig.jumpHosts = resolvedJumpHosts;
          a.sendLog(
            "jump",
            "info",
            `Loaded ${resolvedJumpHosts?.length ?? 0} jump host(s) from server-side host data`,
          );
        }

        if (a.resolvedHostData.useSocks5) {
          a.hostConfig.useSocks5 = a.resolvedHostData.useSocks5;
          a.hostConfig.socks5Host = a.resolvedHostData.socks5Host;
          a.hostConfig.socks5Port = a.resolvedHostData.socks5Port;
          a.hostConfig.socks5Username = a.resolvedHostData.socks5Username;
          a.hostConfig.socks5Password = a.resolvedHostData.socks5Password;
          a.hostConfig.socks5ProxyChain = a.resolvedHostData.socks5ProxyChain;
        }

        if (!a.hostConfig.sshOptions && a.resolvedHostData.sshOptions) {
          a.hostConfig.sshOptions = a.resolvedHostData.sshOptions;
        }

        if (
          (!a.hostConfig.portKnockSequence ||
            a.hostConfig.portKnockSequence.length === 0) &&
          a.resolvedHostData.portKnockSequence &&
          a.resolvedHostData.portKnockSequence.length > 0
        ) {
          a.hostConfig.portKnockSequence = a.resolvedHostData.portKnockSequence;
          a.sendLog(
            "port_knock",
            "info",
            `Loaded ${a.resolvedHostData.portKnockSequence.length} port knock(s) from server-side host data`,
          );
        }
      }
    } catch (error) {
      // A secret reference that needs the user to unlock a vault first
      // (Termix 26.11.3) comes back like a connect policy answer.
      const access = error as {
        code?: unknown;
        requestTab?: unknown;
        requestKind?: unknown;
      };
      if (
        access?.code === "access-required" &&
        typeof access.requestTab === "string"
      ) {
        const message = getErrorMessage(error);
        a.sendLog("auth", "error", message);
        cleanupAuthState(c, a.connectionTimeout);
        c.ws.send(
          JSON.stringify({
            type: "access_required",
            code: access.code,
            message,
            requestTab: access.requestTab,
            requestKind:
              typeof access.requestKind === "string"
                ? access.requestKind
                : null,
            hostId: a.id,
          }),
        );
        return false;
      }
      c.sshLogger.warn(`Failed to resolve server-side host data for ${a.id}`, {
        operation: "ssh_host_data",
        hostId: a.id,
        error: getErrorMessage(error),
      });
    }
  }

  a.serverHostId = resolveServerHostId(a.id, a.resolvedHostData);

  a.autoTmuxEnabled = false;
  a.autoTmuxAskWhenOne = false;
  if (a.serverHostId != null) {
    try {
      a.autoTmuxEnabled =
        (await c.ctx.settings.getHost(a.serverHostId, HOST_KEYS.autoTmux)) ===
        true;
      a.autoTmuxAskWhenOne =
        a.autoTmuxEnabled &&
        (await c.ctx.settings.getHost(
          a.serverHostId,
          HOST_KEYS.autoTmuxAskWhenOne,
        )) === true;
    } catch {
      a.autoTmuxEnabled = false;
    }
  }

  a.shellIntegration = false;
  a.probedShell = null;
  if (a.serverHostId != null) {
    try {
      a.shellIntegration =
        (await c.ctx.settings.getHost(
          a.serverHostId,
          HOST_KEYS.shellIntegration,
        )) === "auto";
    } catch {
      a.shellIntegration = false;
    }
  }

  // X11 needs the host's switch and an X server the admin named.
  a.x11Display = null;
  if (a.serverHostId != null) {
    try {
      if (
        (await c.ctx.settings.getHost(a.serverHostId, HOST_KEYS.forwardX11)) ===
        true
      ) {
        a.x11Display = parseDisplay(
          await c.ctx.settings.get(ADMIN_KEYS.x11Display),
        );
        if (!a.x11Display) {
          a.sendLog(
            "shell",
            "warning",
            "X11 forwarding is on for this host, but no X server is set in Settings, SSH Terminal",
          );
        }
      }
    } catch {
      a.x11Display = null;
    }
  }

  a.tunnel = await resolveTunnelSettings(
    a.serverHostId != null
      ? (key) => c.ctx.settings.getHost(a.serverHostId, key)
      : null,
    (a.hostConfig as Record<string, unknown>).pluginSettings,
  );
  a.cloudflareTunnelEnabled = a.tunnel.enabled;
  a.cfTunnelHostname = a.tunnel.hostname;
  a.cfTunnelPort = a.tunnel.port;
  a.cfTunnelClientId = a.tunnel.clientId;
  a.cfTunnelClientSecret = a.tunnel.clientSecret;
  return true;
}
