import { isAskUsername, isValidLoginName } from "../shared/ask-username.js";
import { takeSavedRoute } from "./helpers.js";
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
import { failAttempt, isCurrent } from "./connection-state.js";

import type {
  ConnectAttempt,
  TerminalConnection,
} from "./terminal-connection.js";

type SavedHost = NonNullable<ConnectAttempt["resolvedHostData"]>;

/** The login saved for the host, as the server resolved it. */
function savedLogin(
  a: ConnectAttempt,
  host: SavedHost,
): ConnectAttempt["resolvedCredentials"] {
  return {
    username: host.username || a.username,
    password: host.password,
    key: host.key,
    // A passphrase typed at the prompt beats the empty saved one.
    keyPassword: a.keyPassword || host.keyPassword,
    keyType: host.keyType,
    authType: host.authType,
    certPublicKey: host.certPublicKey as string | undefined,
  };
}

/**
 * What was typed at the login prompt stands, as does anything sent for a
 * saved login that holds no secret. Replacing it would ask again forever.
 */
function typedLoginWins(a: ConnectAttempt, host: SavedHost): boolean {
  return !!a.hostConfig.userTypedLogin || !(host.password || host.key);
}

/** Which login to use. The one saved for the host is read on the server. */
function chooseLogin(c: TerminalConnection, a: ConnectAttempt): void {
  const typed: ConnectAttempt["resolvedCredentials"] = {
    username: a.username,
    password: a.password,
    key: a.key,
    keyPassword: a.keyPassword,
    keyType: a.keyType,
    authType: a.authType,
    certPublicKey: undefined,
  };
  a.resolvedCredentials = typed;
  const saved = a.id && c.userId ? a.resolvedHostData : null;
  const sentSecret = !!(a.password || a.key);
  if (saved && (!sentSecret || a.credentialId)) {
    a.username = saved.username || a.username;
    a.resolvedCredentials =
      sentSecret && typedLoginWins(a, saved)
        ? { ...typed, username: a.username }
        : savedLogin(a, saved);
    if (!sentSecret) {
      a.sendLog(
        "auth",
        "info",
        "Credentials resolved from server-side host data",
      );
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
}

export async function resolveAttemptCredentials(
  c: TerminalConnection,
  a: ConnectAttempt,
): Promise<boolean> {
  if (a.resolvedHostData && isAskUsername(a.resolvedHostData.username)) {
    const typed = String(a.clientUsername ?? "").trim();
    if (!isValidLoginName(typed)) {
      failAttempt(c, a, {
        type: "error",
        message: "Type the username to log in as",
      });
      return false;
    }
    a.resolvedHostData = { ...a.resolvedHostData, username: typed };
    a.username = typed;
  }

  if (a.resolvedHostData) {
    a.ip = a.resolvedHostData.ip || a.ip;
    a.port = a.resolvedHostData.port || a.port;
  }
  chooseLogin(c, a);
  await resolveAddress(a);
  return true;
}

async function resolveAddress(a: ConnectAttempt): Promise<void> {
  a.connectHost = a.ip;
  a.addresses = undefined;
  a.dnsFailure = null;
  if (a.hostConfig.jumpHosts?.length && a.hostConfig.userId) {
    // The target is only reachable through the jump host's network (e.g. a
    // VPN-only address), so DNS must be resolved there, not on this host.
    a.sendLog(
      "dns",
      "info",
      `Skipping local address resolution of ${a.ip} (resolved by jump host)`,
    );
  } else if (!a.tunnel.enabled) {
    a.sendLog("dns", "info", `Starting address resolution of ${a.ip}`);
    try {
      const resolution = await resolveHostForSshConnect(
        a.ip,
        a.hostConfig.sshOptions?.ipFamily,
      );
      a.addresses = resolution.addresses;
      a.connectHost = resolution.addresses[0];
      if (resolution.attempts > 0) {
        a.sendLog(
          "dns",
          "success",
          `Resolved ${a.ip} to ${resolution.addresses.join(", ")}`,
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
  if (a.tunnel.enabled) {
    const { hostname, port } = normalizeCloudflareEndpoint(
      a.tunnel.hostname || a.ip,
      a.tunnel.port || 443,
    );
    a.sendLog(
      "tcp",
      "info",
      `Connecting via Cloudflare Tunnel to ${hostname}:${port}`,
    );
  } else {
    a.sendLog("tcp", "info", `Connecting to ${a.ip} port ${a.port}`);
  }
}

/** Refuses a host that is not what the app means, or can't be used by it. */
function hostProblem(c: TerminalConnection, a: ConnectAttempt): string | null {
  if (a.resolvedHostData?.loginRequired === true) {
    return HOST_LOGIN_REQUIRED_MESSAGE;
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
    return HOST_NOT_ON_THIS_SERVER_MESSAGE;
  }
  // Phone apps before 2.0 send only the numeric id, which cannot be trusted to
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
    return HOST_ADDRESS_MISMATCH_MESSAGE;
  }
  return null;
}

/** Reads the saved host. False when the attempt can't go on. */
async function loadSavedHost(
  c: TerminalConnection,
  a: ConnectAttempt,
): Promise<boolean> {
  try {
    // Prefer the sync identity. A numeric id belongs to whichever database
    // produced it, so on a sync server it names a different host than the
    // desktop app meant; syncId is the same string on both sides.
    a.resolvedHostData = (await c.ctx.ssh.resolveHost(a.id, {
      syncId: a.hostSyncId,
      allowMissingLogin: true,
    })) as SavedHost | null;
  } catch (error) {
    // A secret reference that needs the user to unlock a vault first comes
    // back like a connect policy answer.
    const access = error as {
      code?: unknown;
      requestTab?: unknown;
      requestKind?: unknown;
    };
    const message = getErrorMessage(error);
    if (
      access?.code === "access-required" &&
      typeof access.requestTab === "string"
    ) {
      a.sendLog("auth", "error", message);
      failAttempt(c, a, {
        type: "access_required",
        code: access.code,
        message,
        requestTab: access.requestTab,
        requestKind:
          typeof access.requestKind === "string" ? access.requestKind : null,
        hostId: a.id,
      });
      return false;
    }
    c.sshLogger.warn(`Failed to resolve server-side host data for ${a.id}`, {
      operation: "ssh_host_data",
      hostId: a.id,
      error: message,
    });
    return true;
  }
  if (!isCurrent(c, a)) return false;

  const problem = hostProblem(c, a);
  if (problem) {
    failAttempt(c, a, { type: "error", message: problem });
    return false;
  }
  if (a.resolvedHostData) {
    takeSavedRoute(a.hostConfig, a.resolvedHostData);
    const hops = a.hostConfig.jumpHosts?.length ?? 0;
    if (hops > 0) a.sendLog("jump", "info", `Loaded ${hops} jump host(s)`);
    const knocks = a.hostConfig.portKnockSequence?.length ?? 0;
    if (knocks > 0) {
      a.sendLog("port_knock", "info", `Loaded ${knocks} port knock(s)`);
    }
  }
  return true;
}

export async function loadServerHost(
  c: TerminalConnection,
  a: ConnectAttempt,
): Promise<boolean> {
  if (a.id && c.userId && !(await loadSavedHost(c, a))) return false;

  // Nothing saved here that this person can use, so it is like Quick Connect.
  if (!a.resolvedHostData && !(a.id < 0)) a.id = 0;
  const hostId = resolveServerHostId(a.id, a.resolvedHostData);
  a.serverHostId = hostId;
  const hostSetting = async (key: string): Promise<unknown> => {
    if (hostId == null) return null;
    try {
      return await c.ctx.settings.getHost(hostId, key);
    } catch {
      return null;
    }
  };

  a.autoTmuxEnabled = (await hostSetting(HOST_KEYS.autoTmux)) === true;
  a.autoTmuxAskWhenOne =
    a.autoTmuxEnabled &&
    (await hostSetting(HOST_KEYS.autoTmuxAskWhenOne)) === true;
  a.shellIntegration =
    (await hostSetting(HOST_KEYS.shellIntegration)) === "auto";
  a.probedShell = null;

  // X11 needs the host's switch and an X server the admin named.
  a.x11Display = null;
  if ((await hostSetting(HOST_KEYS.forwardX11)) === true) {
    a.x11Display = parseDisplay(
      await c.ctx.settings.get(ADMIN_KEYS.x11Display),
    );
    if (!a.x11Display) {
      a.sendLog(
        "shell",
        "warning",
        "X11 forwarding is on for this host, but no X server is set in Settings, Connections",
      );
    }
  }

  a.tunnel = await resolveTunnelSettings(
    hostId != null ? (key) => c.ctx.settings.getHost(hostId, key) : null,
    (a.hostConfig as Record<string, unknown>).pluginSettings,
  );
  return true;
}
