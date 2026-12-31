import ssh2Pkg, { type BaseAgent } from "ssh2";
import { AskingAgent } from "./agent-gate.js";
import { askInSession } from "./session-agent-prompts.js";
import { MemoryAgent } from "./helpers.js";
import { failAttempt, isCurrent } from "./connection-state.js";
import { PASSPHRASE_REQUIRED } from "./connect-events.js";
import type {
  ConnectAttempt,
  TerminalConnection,
} from "./terminal-connection.js";
import type { PluginSshPrepared } from "../../plugins/sdk/backend.js";
import type { SshConnectHost } from "../../hosts/connect/types.js";

const { utils: ssh2Utils } = ssh2Pkg;

type NotReady = Exclude<PluginSshPrepared["outcome"], { status: "ready" }>;

function authTypeOf({
  authType,
  key,
  password,
}: ConnectAttempt["resolvedCredentials"]): string | undefined {
  if (authType) return authType;
  if (key) return "key";
  return password ? "password" : undefined;
}

/** The host as it is dialed: the saved one with this connect's login and route. */
function dialedHost(a: ConnectAttempt, authType: string): SshConnectHost {
  const { hostConfig, resolvedCredentials: login } = a;
  return {
    ...(a.resolvedHostData ?? {}),
    id: a.serverHostId ?? a.id,
    ip: a.ip,
    port: a.port,
    username: a.username,
    userId: hostConfig.userId,
    authType,
    password: login.password,
    key: login.key,
    keyPassword: login.keyPassword,
    keyType: login.keyType,
    certPublicKey: login.certPublicKey,
    // An unsaved host's credential is read by core on the server.
    ...(a.resolvedHostData || !a.credentialId
      ? {}
      : { credentialId: a.credentialId }),
    forceKeyboardInteractive: hostConfig.forceKeyboardInteractive,
    sshOptions: hostConfig.sshOptions,
    jumpHosts: hostConfig.jumpHosts,
    useSocks5: hostConfig.useSocks5,
    socks5Host: hostConfig.socks5Host,
    socks5Port: hostConfig.socks5Port,
    socks5Username: hostConfig.socks5Username,
    socks5Password: hostConfig.socks5Password,
    socks5ProxyChain: hostConfig.socks5ProxyChain,
    portKnockSequence: hostConfig.portKnockSequence,
  };
}

export async function prepareConnectConfig(
  c: TerminalConnection,
  a: ConnectAttempt,
): Promise<boolean> {
  const authType = authTypeOf(a.resolvedCredentials);
  if (!authType) {
    c.sshLogger.error("No valid authentication method provided");
    failAttempt(c, a, {
      type: "error",
      message: "No valid authentication method provided",
    });
    return false;
  }
  a.target = dialedHost(a, authType);

  const prepared = await c.ctx.ssh.prepare(a.target, {
    purpose: "terminal",
    profile: "terminal",
    client: a.conn,
    serverHostId: a.serverHostId ?? undefined,
    hostKeySocket: c.ws,
    interactive: true,
    log: (level, message) => a.sendLog("auth", level, message),
  });
  if (!isCurrent(c, a)) return false;
  a.prepared = prepared;
  a.connectConfig = prepared.config;
  // DNS was resolved above, and skipped when jump hosts do it instead.
  a.connectConfig.host = a.connectHost;
  // The attempt has its own timer, which waits while a person is asked.
  a.connectConfig.readyTimeout = 0;

  if (prepared.outcome.status !== "ready") {
    tellNotReady(c, a, authType, prepared.outcome);
    return false;
  }
  setUpAgentForwarding(c, a);
  return true;
}

/** What to show for a login that can't start, and what to ask for it. */
function tellNotReady(
  c: TerminalConnection,
  a: ConnectAttempt,
  authType: string,
  outcome: NotReady,
): void {
  if (outcome.status === "interaction-required") {
    failAttempt(c, a, {
      type: `${outcome.interaction}_auth_required`,
      hostId: a.id,
    });
    return;
  }
  const { message } = outcome;
  const code = outcome.status === "error" ? outcome.code : null;
  if (code === "passphrase-required") {
    a.sendLog(
      "auth",
      "error",
      "SSH key is encrypted but no passphrase was provided",
    );
    failAttempt(c, a, { ...PASSPHRASE_REQUIRED, message });
    return;
  }
  a.sendLog("auth", "error", message);
  // A host set to password or key with nothing saved: ask for it.
  if (
    outcome.status === "error" &&
    code === "missing-secret" &&
    (outcome.askable || authType === "password" || authType === "key")
  ) {
    failAttempt(c, a, {
      type: "auth_method_not_available",
      reason: "missing_secret",
      message,
    });
    return;
  }
  if (
    outcome.status === "error" &&
    (code === "access-required" || code === "access-denied")
  ) {
    failAttempt(c, a, {
      type: "access_required",
      code,
      message,
      requestTab: outcome.requestTab ?? null,
      requestKind: outcome.requestKind ?? null,
      hostId: a.id,
    });
    return;
  }
  c.sshLogger.error("SSH auth could not be prepared", {
    operation: "terminal_auth_prepare",
    hostId: a.id,
    authType,
    error: message,
  });
  failAttempt(c, a, { type: "error", message });
}

function setUpAgentForwarding(c: TerminalConnection, a: ConnectAttempt): void {
  const config = a.connectConfig;
  if (a.hostConfig.sshOptions?.agentForwarding) {
    if (config.privateKey) {
      const parsed = ssh2Utils.parseKey(
        config.privateKey as Buffer,
        config.passphrase as string | undefined,
      );
      if (parsed instanceof Error) {
        c.sshLogger.warn("Failed to set up agent forwarding", {
          operation: "agent_forward_setup",
          hostId: a.id,
        });
      } else {
        config.agent = new MemoryAgent(parsed);
        config.agentForward = true;
        a.sendLog("auth", "info", "SSH agent forwarding enabled");
      }
    } else if (config.agent) {
      config.agentForward = true;
      a.sendLog(
        "auth",
        "info",
        "SSH agent forwarding enabled (external agent)",
      );
    }
  }
  // A saved host's own setting counts, whatever the app sent along.
  const ask = a.resolvedHostData
    ? a.resolvedHostData.sshOptions?.agentAsk === true
    : a.hostConfig.sshOptions?.agentAsk !== false;
  if (config.agentForward && ask) {
    config.agent = new AskingAgent(
      config.agent as string | BaseAgent,
      askInSession(c.sessionManager, () => a.boundSessionId),
    );
  }
}
