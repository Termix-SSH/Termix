import { isAskUsername, isValidLoginName } from "../shared/ask-username.js";
import { StringDecoder } from "string_decoder";
import { ZmodemGate } from "./zmodem.js";
import { WebSocket } from "ws";
import ssh2Pkg, {
  type Client as SSHClientType,
  type ClientChannel,
  type PseudoTtyOptions,
} from "ssh2";
import { type PluginSshHost } from "../../plugins/sdk/backend.js";
import {
  getErrorMessage,
  hostAddressMismatch,
  HOST_ADDRESS_MISMATCH_MESSAGE,
  HOST_NOT_ON_THIS_SERVER_MESSAGE,
  HOST_LOGIN_REQUIRED_MESSAGE,
  isRetriableDnsError,
  cdCommandFor,
  MemoryAgent,
  resolveHostForSshConnect,
  resolveServerHostId,
  resolveServerJumpHosts,
  authFollowUp,
} from "./helpers.js";
import { SSHAuthManager } from "./keyboard-prompt.js";
import { ADMIN_KEYS, HOST_KEYS } from "./settings.js";
import { bridgeX11, parseDisplay } from "../shared/x11.js";
import {
  findTmuxSession,
  planTmuxAttach,
  readTmuxSessionRef,
} from "./tmux-attach-plan.js";
import { stripTerminalQueries } from "./terminal-queries.js";
import {
  createCloudflareTunnelStream,
  normalizeCloudflareEndpoint,
  resolveTunnelSettings,
} from "./cloudflare-tunnel.js";
import { tmuxHandle } from "./tmux-handle.js";
import { tmuxCreatedAt, tmuxSessionOf } from "./socket-tmux.js";

import { cleanupAuthState, resetConnectionState } from "./socket-auth.js";
import type {
  ConnectAttempt,
  ConnectToHostData,
  TerminalConnection,
} from "./terminal-connection.js";

const { Client, utils: ssh2Utils } = ssh2Pkg;

export async function handleConnectToHost(
  c: TerminalConnection,
  data: ConnectToHostData,
) {
  const a = {} as ConnectAttempt;
  a.connectData = data;
  a.hostConfig = data.hostConfig;
  a.initialPath = data.initialPath;
  a.executeCommand = data.executeCommand;
  a.tmuxAttachSession = data.tmuxAttachSession;
  a.tmuxReattach = readTmuxSessionRef(data.tmuxReattach);
  a.id = a.hostConfig.id;
  a.hostSyncId = a.hostConfig.syncId;
  a.rawIp = a.hostConfig.ip;
  a.clientPort = a.hostConfig.port;
  a.clientUsername = a.hostConfig.username;
  a.password = a.hostConfig.password;
  a.key = a.hostConfig.key;
  a.keyPassword = a.hostConfig.keyPassword;
  a.keyType = a.hostConfig.keyType;
  a.authType = a.hostConfig.authType;
  a.credentialId = a.hostConfig.credentialId;
  a.clientIp = a.rawIp?.replace(/^\[|\]$/g, "").trim() || a.rawIp;
  a.ip = a.clientIp;
  a.port = a.clientPort;
  a.username = a.clientUsername;
  c.sshLogger.info("Resolving SSH host configuration", {
    operation: "terminal_host_resolve",
    sessionId: c.sessionId,
    userId: c.userId,
    hostId: a.id,
  });

  a.sendLog = (
    stage: string,
    level: string,
    message: string,
    details?: Record<string, unknown>,
  ) => {
    c.ws.send(
      JSON.stringify({
        type: "connection_log",
        data: { stage, level, message, details },
      }),
    );
  };

  if (
    !a.username ||
    typeof a.username !== "string" ||
    a.username.trim() === ""
  ) {
    c.sshLogger.error("Invalid username provided", undefined, {
      operation: "ssh_connect",
      hostId: a.id,
      ip: a.ip,
    });
    c.ws.send(
      JSON.stringify({
        type: "error",
        message: "Invalid username provided",
      }),
    );
    return;
  }

  if (!a.ip || typeof a.ip !== "string" || a.ip.trim() === "") {
    c.sshLogger.error("Invalid IP provided", undefined, {
      operation: "ssh_connect",
      hostId: a.id,
      username: a.username,
    });
    c.ws.send(
      JSON.stringify({ type: "error", message: "Invalid IP provided" }),
    );
    return;
  }

  if (!a.port || typeof a.port !== "number" || a.port <= 0) {
    c.sshLogger.error("Invalid port provided", undefined, {
      operation: "ssh_connect",
      hostId: a.id,
      ip: a.ip,
      username: a.username,
      port: a.port,
    });
    c.ws.send(
      JSON.stringify({ type: "error", message: "Invalid port provided" }),
    );
    return;
  }

  if (c.isConnecting || c.isConnected) {
    c.sshLogger.warn("Connection already in progress or established", {
      operation: "ssh_connect",
      hostId: a.id,
      isConnecting: c.isConnecting,
      isConnected: c.isConnected,
    });
    c.ws.send(
      JSON.stringify({
        type: "error",
        message: "Connection already in progress",
        code: "DUPLICATE_CONNECTION",
      }),
    );
    return;
  }

  c.isConnecting = true;
  c.sshConn = new Client();
  a.pendingConn = c.sshConn;

  a.sendLog("dns", "info", `Starting address resolution of ${a.ip}`);
  a.sendLog("tcp", "info", `Connecting to ${a.ip} port ${a.port}`);

  a.onConnectionTimeout = () => {
    if (c.sshConn && c.isConnecting && !c.isConnected) {
      c.sshLogger.error("SSH connection timeout", undefined, {
        operation: "ssh_connect",
        hostId: a.id,
        ip: a.ip,
        port: a.port,
        username: a.username,
      });
      c.ws.send(
        JSON.stringify({
          type: "error",
          message: "SSH connection timeout",
        }),
      );
      if (c.currentSessionId) {
        c.sessionManager.destroySession(c.currentSessionId);
        c.currentSessionId = null;
      }
      cleanupAuthState(c, a.connectionTimeout);
    }
  };

  // Reassigned when an auth provider's onBanner holds the connection open
  // (Tailscale SSH check mode), so the short connect timeout does not tear
  // down a connection the server is deliberately waiting on.
  a.connectionTimeout = setTimeout(a.onConnectionTimeout, 120000);

  a.bannerHoldPending = false;
  a.authRetries = 0;
  a.isAuthRetrying = false;
  a.prepared = null;
  a.connectTarget = null;
  a.clearOnlineStatus = null;

  a.resolvedHostData = null;

  if (a.id && c.userId) {
    try {
      // Prefer the sync identity. A numeric id belongs to whichever database
      // produced it, so on a sync server it names a different host than the
      // desktop app meant; syncId is the same string on both sides.
      // allowMissingLogin is newer than the SDK types; older cores ignore it.
      a.resolvedHostData = (await c.ctx.ssh.resolveHost(a.id, {
        syncId: a.hostSyncId,
        allowMissingLogin: true,
      } as { syncId?: string | null })) as unknown as
        typeof a.resolvedHostData | null;

      if (
        (a.resolvedHostData as { loginRequired?: boolean } | null)
          ?.loginRequired === true
      ) {
        c.ws.send(
          JSON.stringify({
            type: "error",
            message: HOST_LOGIN_REQUIRED_MESSAGE,
          }),
        );
        cleanupAuthState(c, a.connectionTimeout);
        return;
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
        return;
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
        return;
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
        return;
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

  // A host saved as "$ask" logs in as whoever the person typed. Only
  // people who can edit the host can save that, so it is their choice.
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
      return;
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

  // A provider can hold the handshake open pending an out-of-band step
  // (Tailscale SSH check mode delivers its re-auth URL as an auth banner,
  // then blocks while the user logs in via the browser).
  c.sshConn.on(
    "banner",
    c.bind(async (banner: string) => {
      if (!a.prepared?.onBanner) return;
      // A provider in a plugin process answers with a Promise.
      const decision = await Promise.resolve(a.prepared.onBanner(banner)).catch(
        () => undefined,
      );
      if (!decision) return;

      const authType = a.prepared.authType;

      if (decision.action === "hold") {
        a.bannerHoldPending = true;
        clearTimeout(a.connectionTimeout);
        a.connectionTimeout = setTimeout(
          a.onConnectionTimeout,
          decision.timeoutMs,
        );
        a.sendLog("auth", "info", decision.message);
        c.ws.send(
          JSON.stringify({
            type: `${authType}_check_required`,
            hostId: a.id,
            ...decision.details,
          }),
        );
        return;
      }

      if (a.bannerHoldPending) {
        a.bannerHoldPending = false;
        a.sendLog("auth", "info", `${authType} check completed`);
        c.ws.send(
          JSON.stringify({
            type: `${authType}_check_completed`,
            hostId: a.id,
            ...decision.details,
          }),
        );
      }
    }),
  );

  c.sshConn.on(
    "ready",
    c.bind(() => {
      // The tab closed during the handshake: nobody will attach, so
      // don't open a shell that would sit detached until the timeout.
      if (c.ws.readyState !== WebSocket.OPEN) {
        clearTimeout(a.connectionTimeout);
        a.pendingConn.end();
        return;
      }
      if (a.serverHostId != null) {
        a.clearOnlineStatus ??= c.ctx.hosts.trackSession(a.serverHostId);
      }
      clearTimeout(a.connectionTimeout);
      a.isAuthRetrying = false;
      if (a.bannerHoldPending) {
        a.bannerHoldPending = false;
        c.ws.send(
          JSON.stringify({
            type: `${a.prepared?.authType}_check_completed`,
            hostId: a.id,
          }),
        );
      }
      c.sshLogger.success("SSH connection established", {
        operation: "terminal_ssh_connected",
        sessionId: c.sessionId,
        userId: c.userId,
        hostId: a.id,
        ip: a.ip,
      });

      // SSH callbacks use the session owner for deferred audit work.
      void c
        .asSessionOwner(async () => {
          await c.ctx.audit.record({
            action: "ssh_connect",
            resourceType: "host",
            resourceId: String(a.id),
            resourceName: `${a.username}@${a.ip}:${a.port}`,
            success: true,
          });
        })
        .catch((error) => {
          c.sshLogger.warn("Failed to record the SSH connect audit entry", {
            operation: "audit_record_error",
            hostId: a.id,
            error: getErrorMessage(error),
          });
        });
      if (c.totpPromptSent) {
        c.authLogger.success("TOTP verification successful for SSH session", {
          operation: "terminal_totp_success",
          sessionId: c.sessionId,
          userId: c.userId,
          hostId: a.id,
        });
      }
      a.sendLog("handshake", "success", "SSH handshake completed");
      a.sendLog(
        "auth",
        "success",
        `Authentication successful for ${a.username}`,
      );
      a.sendLog("connected", "success", "Connection established");

      const hostDisplayName = `${a.username}@${a.ip}:${a.port}`;
      const tabInstanceId = a.hostConfig.instanceId;
      // The recordings.writer provider decides per host and user.
      const sessionLoggingEnabled = true;
      c.currentSessionId = c.sessionManager.createSession(
        c.userId,
        a.id,
        hostDisplayName,
        data.cols,
        data.rows,
        tabInstanceId,
        sessionLoggingEnabled,
      );
      const createdSession = c.sessionManager.getSession(c.currentSessionId);
      if (createdSession && !createdSession.hostSyncId) {
        createdSession.hostSyncId = a.hostSyncId ?? null;
      }

      // If createSession returned an existing live session (duplicate tabInstanceId),
      // close the newly-established SSH connection and attach this WS to the live session instead.
      const existingSession = c.sessionManager.getSession(c.currentSessionId);
      if (
        existingSession &&
        existingSession.sshStream &&
        !existingSession.sshStream.destroyed &&
        existingSession.sshConn !== c.sshConn
      ) {
        const reusedSessionId = c.currentSessionId;
        c.sshLogger.info(
          "Reusing existing live session after duplicate connectToHost, closing new SSH conn",
          {
            operation: "terminal_reuse_existing_session",
            sessionId: reusedSessionId,
            tabInstanceId,
            userId: c.userId,
          },
        );
        // Null out currentSessionId before ending the duplicate connection so
        // the sshConn "close" handler does not destroy the reused session.
        // Set isDuplicateConnDiscarded so the close handler does not send a
        // "disconnected" message to the new WS that is now attached to the live session.
        // Null out currentSessionId before ending the duplicate connection so
        // the sshConn "close" handler does not destroy the reused session.
        // Set isDuplicateConnDiscarded so the close handler exits without
        // sending a "disconnected" message to the new WS.
        c.currentSessionId = null;
        c.isDuplicateConnDiscarded = true;
        clearTimeout(a.connectionTimeout);
        try {
          c.sshConn?.end();
        } catch {
          /* ignore */
        }
        try {
          c.lastJumpClient?.end();
        } catch {
          /* ignore */
        }
        c.lastJumpClient = null;
        c.sshConn = null;
        c.sshStream = null;

        // Point this WS handler's closure at the live session so the input
        // handler can forward keystrokes via currentSessionId.
        c.currentSessionId = reusedSessionId;
        c.sshStream = existingSession.sshStream;
        c.sshConn = existingSession.sshConn;
        c.isConnecting = false;
        c.isConnected = true;
        c.sessionManager.attachWs(
          reusedSessionId,
          c.userId,
          c.ws,
          tabInstanceId,
        );

        const buffered = stripTerminalQueries(
          c.sessionManager.getBuffer(existingSession),
        );
        if (buffered) {
          c.ws.send(JSON.stringify({ type: "data", data: buffered }));
        }
        c.ws.send(
          JSON.stringify({
            type: "sessionCreated",
            sessionId: reusedSessionId,
          }),
        );
        c.ws.send(
          JSON.stringify({
            type: "sessionAttached",
            sessionId: reusedSessionId,
            tmuxSession: tmuxSessionOf(existingSession),
          }),
        );
        c.ws.send(
          JSON.stringify({
            type: "connected",
            message: "Session reattached",
          }),
        );
        return;
      }

      c.sshLogger.info("Terminal session created after SSH ready", {
        operation: "terminal_session_created",
        sessionId: c.currentSessionId,
        userId: c.userId,
        hostId: a.id,
        tabInstanceId,
        ip: a.ip,
        port: a.port,
      });

      const conn = c.sshConn;

      if (!conn || c.isCleaningUp || !c.sshConn) {
        c.sshLogger.warn(
          "SSH connection was cleaned up before shell could be created",
          {
            operation: "ssh_shell",
            hostId: a.id,
            ip: a.ip,
            port: a.port,
            username: a.username,
            isCleaningUp: c.isCleaningUp,
            connNull: !conn,
            sshConnNull: !c.sshConn,
          },
        );
        c.ws.send(
          JSON.stringify({
            type: "error",
            message:
              "SSH connection was closed before terminal could be created",
          }),
        );
        if (c.currentSessionId) {
          c.sessionManager.destroySession(c.currentSessionId);
          c.currentSessionId = null;
        }
        cleanupAuthState(c, a.connectionTimeout);
        return;
      }

      c.isShellInitializing = true;
      c.isConnecting = false;
      c.isConnected = true;

      if (!c.sshConn) {
        c.sshLogger.error(
          "SSH connection became null right before shell creation",
          {
            operation: "ssh_shell",
            hostId: a.id,
          },
        );
        c.ws.send(
          JSON.stringify({
            type: "error",
            message: "SSH connection lost during setup",
          }),
        );
        c.isShellInitializing = false;
        if (c.currentSessionId) {
          c.sessionManager.destroySession(c.currentSessionId);
          c.currentSessionId = null;
        }
        cleanupAuthState(c, a.connectionTimeout);
        return;
      }

      c.sshLogger.info("Creating shell", {
        operation: "ssh_shell_start",
        hostId: a.id,
        ip: a.ip,
        port: a.port,
        username: a.username,
      });

      let shellCallbackReceived = false;
      const shellTimeout = setTimeout(() => {
        if (!shellCallbackReceived && c.isShellInitializing) {
          c.sshLogger.error(
            "Shell creation timeout - no response from server",
            {
              operation: "ssh_shell_timeout",
              hostId: a.id,
              ip: a.ip,
              port: a.port,
              username: a.username,
            },
          );
          c.isShellInitializing = false;
          c.ws.send(
            JSON.stringify({
              type: "error",
              message:
                "Shell creation timeout. The server may not support interactive shells or the connection was interrupted.",
            }),
          );
          if (c.currentSessionId) {
            c.sessionManager.destroySession(c.currentSessionId);
            c.currentSessionId = null;
          }
          cleanupAuthState(c, a.connectionTimeout);
        }
      }, 15000);

      if (a.x11Display) {
        const stopX11 = bridgeX11(conn as never, a.x11Display, (error) =>
          c.sshLogger.warn("X11 channel could not reach the X server", {
            operation: "ssh_x11",
            hostId: a.id,
            error: getErrorMessage(error),
          }),
        );
        conn.once("close", stopX11);
      }

      conn.shell(
        {
          rows: data.rows,
          cols: data.cols,
          term: "xterm-256color",
        } as PseudoTtyOptions,
        a.x11Display
          ? { x11: { single: false, screen: a.x11Display.screen } }
          : {},
        c.bind((err: Error | undefined, stream: ClientChannel) => {
          shellCallbackReceived = true;
          clearTimeout(shellTimeout);
          c.isShellInitializing = false;

          if (err) {
            c.sshLogger.error("Shell error", err, {
              operation: "ssh_shell",
              hostId: a.id,
              ip: a.ip,
              port: a.port,
              username: a.username,
            });
            c.ws.send(
              JSON.stringify({
                type: "error",
                message: "Shell error: " + err.message,
              }),
            );
            if (c.currentSessionId) {
              c.sessionManager.destroySession(c.currentSessionId);
              c.currentSessionId = null;
            }
            cleanupAuthState(c, a.connectionTimeout);
            return;
          }

          c.sshStream = stream;
          // Keys go out at once, like OpenSSH does for a terminal.
          c.sshConn?.setNoDelay(true);
          c.sshLogger.success("Terminal shell channel opened", {
            operation: "terminal_shell_opened",
            sessionId: c.sessionId,
            userId: c.userId,
            hostId: a.id,
            termType: "xterm-256color",
          });

          if (c.currentSessionId) {
            c.sessionManager.setSSHState(
              c.currentSessionId,
              c.sshConn!,
              stream,
              c.lastJumpClient,
            );
            c.sessionManager.attachWs(c.currentSessionId, c.userId, c.ws);

            c.ws.send(
              JSON.stringify({
                type: "sessionCreated",
                sessionId: c.currentSessionId,
              }),
            );

            c.sshLogger.info("Session ready for persistence", {
              operation: "session_ready",
              sessionId: c.currentSessionId,
              userId: c.userId,
              hostId: a.id,
            });
          }

          const boundSessionId = c.currentSessionId;
          // A single TCP/SSH packet boundary can split a multi-byte UTF-8
          // character (e.g. the box-drawing glyphs mc/htop use for borders).
          // Buffer.toString("utf-8") on each chunk independently replaces the
          // split bytes with U+FFFD, which shows up as corrupted/inserted
          // characters. StringDecoder carries incomplete trailing bytes over
          // to the next chunk so multi-byte characters decode correctly.
          const decoder = new StringDecoder("utf-8");
          const zmodem = new ZmodemGate();
          zmodem.enable(data.zmodem === true);
          if (boundSessionId) c.zmodemGates.set(boundSessionId, zmodem);

          stream.on("data", (chunk: Buffer) => {
            const parts = zmodem.split(chunk);
            if (parts.text) sendText(parts.text);
            if (parts.binary) {
              // Only the owner's tab runs the transfer, and it never goes
              // into the replay buffer or a recording.
              c.sessionManager.broadcast(
                boundSessionId!,
                { type: "zdata", data: parts.binary.toString("base64") },
                (participant) => participant.isOwner,
              );
              c.sessionManager.applyBackpressure(boundSessionId!, stream);
            }
          });

          const sendText = (data: Buffer) => {
            try {
              const utf8String = decoder.write(data);

              if (!utf8String) return;

              const session = c.sessionManager.getSession(boundSessionId);
              if (session) {
                c.sessionManager.bufferOutput(boundSessionId!, utf8String);
                c.sessionManager.broadcast(boundSessionId!, {
                  type: "data",
                  data: utf8String,
                });
                c.sessionManager.applyBackpressure(boundSessionId!, stream);
              }
            } catch (error) {
              c.sshLogger.error("Error encoding terminal data", error, {
                operation: "terminal_data_encoding",
                hostId: a.id,
                dataLength: data.length,
              });
              const fallback = data.toString("latin1");
              const session = c.sessionManager.getSession(boundSessionId);
              if (session) {
                c.sessionManager.bufferOutput(boundSessionId!, fallback);
                c.sessionManager.broadcast(boundSessionId!, {
                  type: "data",
                  data: fallback,
                });
              }
            }
          };

          stream.on("close", (code: number | null) => {
            if (boundSessionId) c.zmodemGates.delete(boundSessionId);
            const session = c.sessionManager.getSession(boundSessionId);
            if (session) {
              if (code != null) {
                c.sessionManager.broadcast(boundSessionId!, {
                  type: "session_ended",
                  code,
                });
              } else {
                c.sessionManager.broadcast(boundSessionId!, {
                  type: "disconnected",
                  message: "Connection lost",
                  graceful: true,
                });
              }
            }
            if (boundSessionId) {
              c.sessionManager.destroySession(boundSessionId);
              if (c.currentSessionId === boundSessionId) {
                c.currentSessionId = null;
              }
            }
          });

          stream.on("error", (err: Error) => {
            c.sshLogger.error("SSH stream error", err, {
              operation: "ssh_stream",
              hostId: a.id,
              ip: a.ip,
              port: a.port,
              username: a.username,
            });
            const session = c.sessionManager.getSession(boundSessionId);
            if (session) {
              c.sessionManager.broadcast(boundSessionId!, {
                type: "error",
                message: "SSH stream error: " + err.message,
              });
            }
          });

          const autoTmux = a.autoTmuxEnabled;

          // Helper to run initialPath/executeCommand after the shell
          // (or tmux session) is ready
          const runPostShellCommands = (delay: number) => {
            setTimeout(() => {
              if (a.initialPath && a.initialPath.trim() !== "") {
                const cdCommand = cdCommandFor(a.initialPath);
                if (cdCommand) stream.write(cdCommand);
              }
              if (a.executeCommand && a.executeCommand.trim() !== "") {
                setTimeout(() => {
                  stream.write(`${a.executeCommand}\r`);
                }, 300);
              }
            }, delay);
          };

          // The tmux service is another plugin's, reached asynchronously.
          void (async () => {
            const tmux =
              (a.tmuxAttachSession || autoTmux) && conn
                ? await c.deps.getTmux().catch(() => null)
                : null;
            const shell = tmuxHandle(conn, stream);
            if (a.tmuxAttachSession && conn && tmux) {
              // Direct attach (tmux monitor): the session is known to exist, so
              // skip detection and reuse the same path as the manual
              // "tmux_attach" websocket message.
              void tmux
                .attachOrCreate(
                  shell,
                  a.tmuxAttachSession,
                  undefined,
                  a.serverHostId ?? a.id,
                )
                .catch(() => {});
              {
                const session = c.sessionManager.getSession(boundSessionId);
                if (session) {
                  session.tmuxSessionName = a.tmuxAttachSession;
                  session.tmuxSessionCreated = null;
                }
              }
              c.sshLogger.info("Attached to requested tmux session", {
                operation: "tmux_direct_attach",
                sessionName: a.tmuxAttachSession,
                hostId: a.id,
              });
              c.ws.send(
                JSON.stringify({
                  type: "tmux_session_attached",
                  sessionName: a.tmuxAttachSession,
                }),
              );
            } else if (autoTmux && conn && tmux) {
              (async () => {
                try {
                  const detection = await tmux.detect(shell);
                  // A tab whose session ended goes back to the tmux
                  // session it was showing, however many the host has.
                  const previous = a.tmuxReattach
                    ? findTmuxSession(detection.sessions, a.tmuxReattach)
                    : null;
                  const plan = previous
                    ? "attach"
                    : planTmuxAttach(detection.sessions, a.autoTmuxAskWhenOne);
                  if (!detection.available) {
                    c.sshLogger.warn("tmux not found on remote host", {
                      operation: "tmux_detection",
                      hostId: a.id,
                    });
                    c.ws.send(
                      JSON.stringify({
                        type: "tmux_unavailable",
                        message:
                          "tmux is not installed on the remote host. Falling back to standard shell.",
                      }),
                    );
                    runPostShellCommands(0);
                  } else if (plan === "create") {
                    const newName = `termix-${a.id}-${Date.now().toString(36).slice(-4)}`;
                    void tmux
                      .attachOrCreate(
                        shell,
                        undefined,
                        newName,
                        a.serverHostId ?? a.id,
                      )
                      .catch(() => {});
                    const confirmed = await tmux.waitForSession(shell, newName);
                    const created = await tmuxCreatedAt(tmux, shell, confirmed);
                    const session = c.sessionManager.getSession(boundSessionId);
                    if (session) {
                      session.tmuxSessionName = confirmed;
                      session.tmuxSessionCreated = created ?? null;
                    }
                    c.sshLogger.info("Created new tmux session", {
                      operation: "tmux_new_session",
                      sessionName: confirmed,
                      hostId: a.id,
                    });
                    c.ws.send(
                      JSON.stringify({
                        type: "tmux_session_created",
                        sessionName: confirmed,
                        created,
                      }),
                    );
                    runPostShellCommands(0);
                  } else if (plan === "attach") {
                    const target = previous ?? detection.sessions[0];
                    const sessionName = target.name;
                    void tmux
                      .attachOrCreate(
                        shell,
                        sessionName,
                        undefined,
                        a.serverHostId ?? a.id,
                      )
                      .catch(() => {});
                    const session = c.sessionManager.getSession(boundSessionId);
                    if (session) {
                      session.tmuxSessionName = sessionName;
                      session.tmuxSessionCreated = target.created ?? null;
                    }
                    c.sshLogger.info(
                      previous
                        ? "Reattached to the tab's tmux session"
                        : "Auto-attached to the only tmux session",
                      {
                        operation: previous
                          ? "tmux_reattach"
                          : "tmux_auto_attach",
                        sessionName,
                        hostId: a.id,
                      },
                    );
                    c.ws.send(
                      JSON.stringify({
                        type: "tmux_session_attached",
                        sessionName,
                        created: target.created,
                      }),
                    );
                    // Reattaching: the session has its own state, so
                    // initialPath/executeCommand are not re-run in it.
                  } else {
                    c.sshLogger.info(
                      "Multiple tmux sessions found, sending list to frontend",
                      {
                        operation: "tmux_sessions_available",
                        sessions: detection.sessions,
                        hostId: a.id,
                      },
                    );
                    c.ws.send(
                      JSON.stringify({
                        type: "tmux_sessions_available",
                        sessions: detection.sessions,
                      }),
                    );
                    // Commands deferred until user picks a session
                  }
                } catch (error) {
                  c.sshLogger.error("tmux detection failed", error, {
                    operation: "tmux_detection_error",
                    hostId: a.id,
                  });
                  // Fallback: run commands in plain shell
                  runPostShellCommands(0);
                }
              })();
            } else {
              // No tmux -- run commands directly as before
              runPostShellCommands(0);
            }
          })();

          // Only a brand new shell runs the post connect setup. A
          // reattach or a joined share must not type it again.
          c.ws.send(
            JSON.stringify({
              type: "connected",
              message: "SSH connected",
              newSession: true,
            }),
          );

          if (a.id && c.userId) {
            const hostName =
              a.resolvedHostData?.userId === c.userId &&
              typeof a.resolvedHostData?.name === "string" &&
              a.resolvedHostData.name
                ? a.resolvedHostData.name
                : `${a.username}@${a.ip}:${a.port}`;
            void c
              .asSessionOwner(async () => {
                try {
                  await c.ctx.events.emit("host.login", {
                    hostId: a.id,
                    userId: c.userId,
                    sshUser: a.username,
                    fromIp: c.connection.clientIp,
                  });
                } catch (error) {
                  c.sshLogger.warn("Failed to dispatch login event", {
                    operation: "login_event_dispatch_error",
                    hostId: a.id,
                    error: getErrorMessage(error),
                  });
                }
                await c.ctx.hosts.recordActivity(a.id, "terminal", hostName);
              })
              .catch((error) => {
                c.sshLogger.warn("Failed to log terminal activity", {
                  operation: "activity_log_error",
                  userId: c.userId,
                  hostId: a.id,
                  error: getErrorMessage(error),
                });
              });
          }
        }),
      );
    }),
  );

  c.sshConn.on(
    "error",
    c.bind(async (err: Error) => {
      clearTimeout(a.connectionTimeout);

      a.sendLog("error", "error", `Connection error: ${err.message}`);

      c.sshLogger.error("SSH connection error", err, {
        operation: "ssh_connect",
        hostId: a.id,
        ip: a.ip,
        port: a.port,
        username: a.username,
        authType: a.resolvedCredentials.authType,
        browserSignInId: c.browserSignInId,
        isKeyboardInteractive: c.isKeyboardInteractive,
        hasKeyboardInteractiveFinish: !!c.keyboardInteractiveFinish,
      });

      // The provider decides what an auth failure means: clear a cached
      // certificate and ask for a new sign-in, retry once, or give up with
      // its own message.
      const followUp = await authFollowUp(a.prepared?.onAuthFailed, {
        error: err,
        retries: a.authRetries,
        canRetry: !a.connectConfig.sock && !a.bannerHoldPending,
        methodNotAvailable: a.authMethodNotAvailable,
      });

      if (followUp?.status === "interaction-required") {
        if (c.currentSessionId) {
          c.sessionManager.destroySession(c.currentSessionId);
          c.currentSessionId = null;
        }
        cleanupAuthState(c, a.connectionTimeout);
        a.sendLog("auth", "error", followUp.message);
        c.ws.send(
          JSON.stringify({
            type: `${followUp.interaction}_auth_required`,
            hostId: a.id,
            message: followUp.message,
          }),
        );
        return;
      }

      if (
        err.message.includes("Cannot parse privateKey") &&
        err.message.includes("no passphrase")
      ) {
        a.sendLog(
          "auth",
          "error",
          "SSH key is encrypted but no passphrase was provided",
        );
        c.isAwaitingAuthCredentials = true;
        if (c.currentSessionId) {
          c.sessionManager.destroySession(c.currentSessionId);
          c.currentSessionId = null;
        }
        cleanupAuthState(c, a.connectionTimeout);
        c.ws.send(
          JSON.stringify({
            type: "passphrase_required",
            message:
              "The SSH key is encrypted. Please enter the passphrase to unlock it.",
          }),
        );
        return;
      }

      if (followUp?.status === "retry") {
        a.authRetries++;
        a.sendLog("auth", "info", followUp.message);
        c.sshLogger.info("Retrying SSH auth with provider changes", {
          operation: "ssh_auth_retry",
          hostId: a.id,
          userId: c.userId,
        });

        clearTimeout(a.connectionTimeout);
        a.connectionTimeout = setTimeout(
          a.onConnectionTimeout,
          (a.connectConfig.readyTimeout as number | undefined) ?? 120000,
        );

        Object.assign(a.connectConfig, followUp.patch);

        // ssh2's connect() ends an open socket and reconnects on close, keeping
        // every listener attached, so the same client can be reused here.
        a.isAuthRetrying = true;
        c.sshConn.connect(a.connectConfig);
        return;
      }

      if (followUp?.status === "error") {
        a.sendLog("auth", "error", followUp.message);
        if (c.currentSessionId) {
          c.sessionManager.destroySession(c.currentSessionId);
          c.currentSessionId = null;
        }
        cleanupAuthState(c, a.connectionTimeout);
        c.ws.send(JSON.stringify({ type: "error", message: followUp.message }));
        return;
      }

      if (
        a.authMethodNotAvailable &&
        a.resolvedCredentials.authType === "none" &&
        !c.isKeyboardInteractive
      ) {
        a.sendLog(
          "auth",
          "error",
          "Server does not support keyboard-interactive authentication",
        );
        c.isAwaitingAuthCredentials = true;
        if (c.currentSessionId) {
          c.sessionManager.destroySession(c.currentSessionId);
          c.currentSessionId = null;
        }
        cleanupAuthState(c, a.connectionTimeout);
        c.ws.send(
          JSON.stringify({
            type: "auth_method_not_available",
            message:
              "The server does not support keyboard-interactive authentication. Please provide credentials.",
          }),
        );
        return;
      }

      if (
        a.resolvedCredentials.authType === "none" &&
        err.message.includes("All configured authentication methods failed") &&
        !c.isKeyboardInteractive
      ) {
        c.isAwaitingAuthCredentials = true;
        if (c.currentSessionId) {
          c.sessionManager.destroySession(c.currentSessionId);
          c.currentSessionId = null;
        }
        cleanupAuthState(c, a.connectionTimeout);
        c.ws.send(
          JSON.stringify({
            type: "auth_method_not_available",
            message:
              "The server does not support keyboard-interactive authentication. Please provide credentials.",
          }),
        );
        return;
      }

      if (
        c.isKeyboardInteractive &&
        c.keyboardInteractiveFinish &&
        err.message.includes("All configured authentication methods failed")
      ) {
        c.sshLogger.warn(
          "Authentication error during keyboard-interactive - SKIPPING cleanup, waiting for user response",
          {
            operation: "ssh_error_during_keyboard_interactive_skip_cleanup",
            hostId: a.id,
            error: err.message,
          },
        );
        resetConnectionState(c);
        return;
      }

      c.sshLogger.error("Proceeding with cleanup after error", {
        operation: "ssh_error_cleanup",
        hostId: a.id,
        error: err.message,
      });

      if (
        err.message.includes("authentication") ||
        err.message.includes("Authentication")
      ) {
        c.authLogger.error("SSH authentication failed", err, {
          operation: "terminal_ssh_auth_failed",
          sessionId: c.sessionId,
          userId: c.userId,
          hostId: a.id,
          authType: a.resolvedCredentials.authType,
        });
        a.sendLog("auth", "error", `Authentication failed: ${err.message}`);
      } else {
        a.sendLog("error", "error", `Connection failed: ${err.message}`);
      }

      let errorMessage = "SSH error: " + err.message;
      if (err.message.includes("No matching key exchange algorithm")) {
        errorMessage =
          "SSH error: No compatible key exchange algorithm found. This may be due to an older SSH server or network device.";
      } else if (err.message.includes("No matching cipher")) {
        errorMessage =
          "SSH error: No compatible cipher found. This may be due to an older SSH server or network device.";
      } else if (err.message.includes("No matching MAC")) {
        errorMessage =
          "SSH error: No compatible MAC algorithm found. This may be due to an older SSH server or network device.";
      } else if (
        err.message.includes("ENOTFOUND") ||
        err.message.includes("ENOENT")
      ) {
        errorMessage =
          "SSH error: Could not resolve hostname or connect to server.";
      } else if (err.message.includes("ECONNREFUSED")) {
        errorMessage =
          "SSH error: Connection refused. The server may not be running or the port may be incorrect.";
      } else if (err.message.includes("ENETUNREACH")) {
        const isIPv6 = a.ip && a.ip.includes(":");
        errorMessage = isIPv6
          ? "SSH error: Network unreachable. IPv6 may not be available in this environment. If running in Docker, enable IPv6 in the Docker daemon and network configuration."
          : "SSH error: Network unreachable. Check your network configuration and routing.";
      } else if (err.message.includes("ETIMEDOUT")) {
        errorMessage =
          "SSH error: Connection timed out. Check your network connection and server availability.";
      } else if (
        err.message.includes("ECONNRESET") ||
        err.message.includes("EPIPE")
      ) {
        errorMessage =
          "SSH error: Connection was reset. This may be due to network issues or server timeout.";
      } else if (
        err.message.includes("authentication failed") ||
        err.message.includes("Permission denied")
      ) {
        errorMessage =
          "SSH error: Authentication failed. Please check your username and password/key.";
      }

      c.ws.send(JSON.stringify({ type: "error", message: errorMessage }));
      if (c.currentSessionId) {
        c.sessionManager.destroySession(c.currentSessionId);
        c.currentSessionId = null;
      }
      cleanupAuthState(c, a.connectionTimeout);
    }),
  );

  c.sshConn.on(
    "close",
    c.bind(() => {
      // The +password retry ends the socket before reconnecting; that close is
      // part of the retry, not a disconnect.
      if (a.isAuthRetrying) {
        return;
      }

      a.clearOnlineStatus?.();
      a.clearOnlineStatus = null;

      clearTimeout(a.connectionTimeout);
      c.sshLogger.info("SSH connection closed", {
        operation: "terminal_ssh_disconnected",
        sessionId: c.sessionId,
        userId: c.userId,
        hostId: a.id,
      });

      if (c.isDuplicateConnDiscarded) {
        cleanupAuthState(c, a.connectionTimeout);
        return;
      }

      if (c.isAwaitingAuthCredentials) {
        if (c.currentSessionId) {
          c.sessionManager.destroySession(c.currentSessionId);
          c.currentSessionId = null;
        }
        cleanupAuthState(c, a.connectionTimeout);
        return;
      }

      if (c.isShellInitializing || (c.isConnected && !c.sshStream)) {
        c.sshLogger.warn("SSH connection closed during shell initialization", {
          operation: "ssh_close_during_init",
          hostId: a.id,
          ip: a.ip,
          port: a.port,
          username: a.username,
          isShellInitializing: c.isShellInitializing,
          hasStream: !!c.sshStream,
        });
        if (c.ws.readyState === WebSocket.OPEN) {
          c.ws.send(
            JSON.stringify({
              type: "error",
              message:
                "Connection closed during shell initialization. The server may have rejected the shell request.",
            }),
          );
        }
      } else {
        if (c.ws.readyState === WebSocket.OPEN) {
          c.ws.send(
            JSON.stringify({
              type: "disconnected",
              message: "Connection closed",
            }),
          );
        }
      }
      if (c.currentSessionId) {
        c.sessionManager.destroySession(c.currentSessionId);
        c.currentSessionId = null;
      }
      cleanupAuthState(c, a.connectionTimeout);
    }),
  );

  a.sshAuthManager = new SSHAuthManager({
    ssh: c.ctx.ssh,
    log: c.sshLogger,
    userId: c.userId,
    ws: c.ws,
    hostId: a.id || 0,
    isKeyboardInteractive: c.isKeyboardInteractive,
    keyboardInteractiveFinish: c.keyboardInteractiveFinish,
    totpPromptSent: c.totpPromptSent,
    browserSignInId: c.browserSignInId,
    totpTimeout: c.totpTimeout,
    browserSignInTimeout: c.browserSignInTimeout,
    totpAttempts: 0,
  });

  c.sshConn.on(
    "keyboard-interactive",
    c.bind(
      async (
        name: string,
        instructions: string,
        instructionsLang: string,
        prompts: Array<{ prompt: string; echo: boolean }>,
        finish: (responses: string[]) => void,
      ) => {
        if (a.connectionTimeout) {
          clearTimeout(a.connectionTimeout);
        }

        await a.sshAuthManager.handleKeyboardInteractive(
          name,
          instructions,
          instructionsLang,
          prompts,
          finish,
          a.resolvedCredentials as unknown as Parameters<
            typeof a.sshAuthManager.handleKeyboardInteractive
          >[5],
          // The resolved host carries the plugin host settings that
          // keyboard-interactive handlers read.
          a.connectTarget ?? a.hostConfig,
        );

        c.isKeyboardInteractive =
          a.sshAuthManager.context.isKeyboardInteractive;
        c.keyboardInteractiveFinish =
          a.sshAuthManager.context.keyboardInteractiveFinish;
        c.totpPromptSent = a.sshAuthManager.context.totpPromptSent;
        c.browserSignInId = a.sshAuthManager.context.browserSignInId;
        c.totpTimeout = a.sshAuthManager.context.totpTimeout;
        c.browserSignInTimeout = a.sshAuthManager.context.browserSignInTimeout;
      },
    ),
  );

  a.effectiveAuthType =
    a.resolvedCredentials.authType ||
    (a.resolvedCredentials.key
      ? "key"
      : a.resolvedCredentials.password
        ? "password"
        : undefined);
  if (!a.effectiveAuthType) {
    c.sshLogger.error("No valid authentication method provided");
    c.ws.send(
      JSON.stringify({
        type: "error",
        message: "No valid authentication method provided",
      }),
    );
    return;
  }

  a.connectTarget = {
    ...(a.resolvedHostData ?? {}),
    id: a.serverHostId ?? a.id,
    ip: a.ip,
    port: a.port,
    username: a.username,
    userId: a.hostConfig.userId,
    authType: a.effectiveAuthType,
    password: a.resolvedCredentials.password,
    key: a.resolvedCredentials.key,
    keyPassword: a.resolvedCredentials.keyPassword,
    keyType: a.resolvedCredentials.keyType,
    certPublicKey: a.resolvedCredentials.certPublicKey,
    // An unsaved host's credential is read by core on the server.
    ...(a.resolvedHostData || !a.credentialId
      ? {}
      : { credentialId: a.credentialId }),
    forceKeyboardInteractive: a.hostConfig.forceKeyboardInteractive,
    sshOptions: a.hostConfig.sshOptions,
    jumpHosts: a.hostConfig.jumpHosts,
    useSocks5: a.hostConfig.useSocks5,
    socks5Host: a.hostConfig.socks5Host,
    socks5Port: a.hostConfig.socks5Port,
    socks5Username: a.hostConfig.socks5Username,
    socks5Password: a.hostConfig.socks5Password,
    socks5ProxyChain: a.hostConfig.socks5ProxyChain,
    portKnockSequence: a.hostConfig.portKnockSequence,
  } as PluginSshHost;

  a.built = await c.ctx.ssh.prepare(a.connectTarget, {
    purpose: "terminal",
    profile: "terminal",
    client: c.sshConn,
    serverHostId: a.serverHostId ?? undefined,
    hostKeySocket: c.ws,
    interactive: true,
    log: (level, message) => a.sendLog("auth", level, message),
  });
  a.connectConfig = a.built.config;
  // DNS was resolved above, and skipped when jump hosts do it instead.
  a.connectConfig.host = a.connectHost;
  a.prepared = a.built;

  if (a.built.outcome.status !== "ready") {
    const outcome = a.built.outcome;
    if (outcome.status === "interaction-required") {
      c.ws.send(
        JSON.stringify({
          type: `${outcome.interaction}_auth_required`,
          hostId: a.id,
        }),
      );
      return;
    }
    if (outcome.status === "error" && outcome.code === "passphrase-required") {
      a.sendLog(
        "auth",
        "error",
        "SSH key is encrypted but no passphrase was provided",
      );
      c.isAwaitingAuthCredentials = true;
      cleanupAuthState(c, a.connectionTimeout);
      c.ws.send(
        JSON.stringify({
          type: "passphrase_required",
          message: outcome.message,
        }),
      );
      return;
    }
    // A host set to password or key with nothing saved: ask for it.
    if (
      outcome.status === "error" &&
      outcome.code === "missing-secret" &&
      (a.effectiveAuthType === "password" || a.effectiveAuthType === "key")
    ) {
      a.sendLog("auth", "error", outcome.message);
      c.isAwaitingAuthCredentials = true;
      cleanupAuthState(c, a.connectionTimeout);
      c.ws.send(
        JSON.stringify({
          type: "auth_method_not_available",
          reason: "missing_secret",
          message: outcome.message,
        }),
      );
      return;
    }
    // Termix 26.11.1+ connect policy. Cast since older SDK types lack it.
    const access = outcome as {
      code?: string;
      requestTab?: string;
      requestKind?: string;
    };
    if (
      outcome.status === "error" &&
      (access.code === "access-required" || access.code === "access-denied")
    ) {
      a.sendLog("auth", "error", outcome.message);
      cleanupAuthState(c, a.connectionTimeout);
      c.ws.send(
        JSON.stringify({
          type: "access_required",
          code: access.code,
          message: outcome.message,
          requestTab: access.requestTab ?? null,
          requestKind: access.requestKind ?? null,
          hostId: a.id,
        }),
      );
      return;
    }
    c.sshLogger.error("SSH auth could not be prepared", {
      operation: "terminal_auth_prepare",
      hostId: a.id,
      authType: a.effectiveAuthType,
      error: outcome.message,
    });
    a.sendLog("auth", "error", outcome.message);
    c.ws.send(JSON.stringify({ type: "error", message: outcome.message }));
    return;
  }

  if (a.hostConfig.sshOptions?.agentForwarding) {
    if (a.connectConfig.privateKey) {
      try {
        const parsed = ssh2Utils.parseKey(
          a.connectConfig.privateKey as Buffer,
          a.connectConfig.passphrase as string | undefined,
        );
        if (parsed && !(parsed instanceof Error)) {
          a.connectConfig.agent = new MemoryAgent(parsed);
          a.connectConfig.agentForward = true;
          a.sendLog("auth", "info", "SSH agent forwarding enabled");
        }
      } catch {
        c.sshLogger.warn("Failed to set up agent forwarding", {
          operation: "agent_forward_setup",
          hostId: a.id,
        });
      }
    } else if (a.connectConfig.agent) {
      a.connectConfig.agentForward = true;
      a.sendLog(
        "auth",
        "info",
        "SSH agent forwarding enabled (external agent)",
      );
    }
  }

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
    return;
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
    return;
  }
  if (c.ws.readyState !== WebSocket.OPEN) {
    a.dropTransport();
    clearTimeout(a.connectionTimeout);
    return;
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
  c.sshConn.connect(a.connectConfig);
}
