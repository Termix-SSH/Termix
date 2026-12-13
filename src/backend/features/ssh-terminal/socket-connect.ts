import { isAskUsername, isValidLoginName } from "../shared/ask-username.js";
import { WebSocket } from "ws";
import ssh2Pkg, { type Client as SSHClientType } from "ssh2";
import { type PluginSshHost } from "../../plugins/sdk/backend.js";
import {
  getErrorMessage,
  hostAddressMismatch,
  HOST_ADDRESS_MISMATCH_MESSAGE,
  HOST_NOT_ON_THIS_SERVER_MESSAGE,
  HOST_LOGIN_REQUIRED_MESSAGE,
  isRetriableDnsError,
  MemoryAgent,
  resolveHostForSshConnect,
  resolveServerHostId,
  resolveServerJumpHosts,
} from "./helpers.js";
import { SSHAuthManager } from "./keyboard-prompt.js";
import { ADMIN_KEYS, HOST_KEYS } from "./settings.js";
import { parseDisplay } from "../shared/x11.js";
import { readTmuxSessionRef } from "./tmux-attach-plan.js";
import {
  createCloudflareTunnelStream,
  normalizeCloudflareEndpoint,
  resolveTunnelSettings,
} from "./cloudflare-tunnel.js";

import { cleanupAuthState } from "./socket-auth.js";
import type {
  ConnectAttempt,
  ConnectToHostData,
  TerminalConnection,
} from "./terminal-connection.js";
import {
  onConnectionClose,
  onKeyboardInteractive,
  onConnectionError,
  onBanner,
} from "./connect-events.js";
import { onConnectionReady } from "./connect-ready.js";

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
    c.bind((banner: string) => onBanner(c, a, banner)),
  );

  c.sshConn.on(
    "ready",
    c.bind(() => onConnectionReady(c, a)),
  );

  c.sshConn.on(
    "error",
    c.bind((err: Error) => onConnectionError(c, a, err)),
  );

  c.sshConn.on(
    "close",
    c.bind(() => onConnectionClose(c, a)),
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
      (
        name: string,
        instructions: string,
        instructionsLang: string,
        prompts: Array<{ prompt: string; echo: boolean }>,
        finish: (responses: string[]) => void,
      ) =>
        onKeyboardInteractive(
          c,
          a,
          name,
          instructions,
          instructionsLang,
          prompts,
          finish,
        ),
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
