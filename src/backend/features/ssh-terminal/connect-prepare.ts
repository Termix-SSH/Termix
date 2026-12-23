import ssh2Pkg, { type BaseAgent } from "ssh2";
import { AskingAgent } from "./agent-gate.js";
import { askInSession } from "./agent-prompts.js";
import { MemoryAgent } from "./helpers.js";

import { cleanupAuthState } from "./socket-auth.js";

import type {
  ConnectAttempt,
  TerminalConnection,
} from "./terminal-connection.js";
import type { SshConnectHost } from "../../hosts/connect/types.js";

const { utils: ssh2Utils } = ssh2Pkg;

export async function prepareConnectConfig(
  c: TerminalConnection,
  a: ConnectAttempt,
): Promise<boolean> {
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
    return false;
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
  } as SshConnectHost;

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
      return false;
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
      return false;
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
      return false;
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
      return false;
    }
    c.sshLogger.error("SSH auth could not be prepared", {
      operation: "terminal_auth_prepare",
      hostId: a.id,
      authType: a.effectiveAuthType,
      error: outcome.message,
    });
    a.sendLog("auth", "error", outcome.message);
    c.ws.send(JSON.stringify({ type: "error", message: outcome.message }));
    return false;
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
  // A saved host's own setting counts, whatever the app sent along.
  const saved = a.resolvedHostData?.sshOptions;
  const ask = a.resolvedHostData
    ? saved?.agentAsk === true
    : a.hostConfig.sshOptions?.agentAsk !== false;
  if (a.connectConfig.agentForward && ask) {
    a.connectConfig.agent = new AskingAgent(
      a.connectConfig.agent as string | BaseAgent,
      askInSession(
        c.sessionManager,
        () => a.boundSessionId ?? c.currentSessionId,
      ),
    );
  }
  return true;
}
