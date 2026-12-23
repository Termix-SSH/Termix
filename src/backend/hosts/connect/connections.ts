/**
 * SSH connections someone owns: a built-in feature, or a plugin through
 * ctx.ssh. Everything goes through core's connect pipeline as a named user,
 * and what is still open closes when the owner stops.
 */

import type { Client } from "ssh2";
import type {
  PluginSshConnectOptions,
  PluginSshExecOptions,
  PluginSshExecResult,
  PluginSshPromptChannel,
} from "../../plugins/sdk/backend.js";
import { PluginSshInteractionError } from "../../plugins/sdk/backend.js";
import type { DisposableBag } from "../../plugins/disposables.js";
import type { AuditCall } from "../../plugins/audit-calls.js";
import { hostStatus } from "../../plugins/host-status-provider.js";
import { hostIdOf, recordExec } from "../../plugins/exec-capture.js";
import {
  getSshAuthProvider,
  listSshAuthProviders,
} from "./auth-provider-registry.js";
import {
  classifyKeyboardInteractive,
  classifyKeyboardInteractiveNow,
} from "./keyboard-interactive.js";
import { ensureCoreSshAuthProviders } from "./core-providers.js";
import type { OpenTransportOptions } from "./transport.js";
import type {
  MutableConnectConfig,
  SshAuthLog,
  SshAuthFailureContext,
  SshConnectHost,
  SshConnectProfile,
  SshConnectPurpose,
} from "./types.js";

/** A host and the user the connection runs as. */
export interface HostTarget {
  /** An id is resolved with an access check. */
  host: number | SshConnectHost;
  userId: string;
  /** The saved host behind it, which a working login marks online. */
  savedId?: number;
}

export interface HostConnection {
  client: Client;
  jumpClient: Client | null;
  host: SshConnectHost;
  dispose: () => void;
}

export interface PrepareOptions {
  purpose?: string;
  profile?: string;
  client: unknown;
  serverHostId?: number;
  log?: SshAuthLog;
  interactive?: boolean;
  hostKeySocket?: unknown;
}

export interface StartInteractionRequest {
  hostId: number;
  socket: unknown;
  requestOrigin: string;
  payload?: Record<string, unknown>;
}

interface Deps {
  /** The feature or plugin id. In audit rows, pool keys and connect rules. */
  owner: string;
  bag: DisposableBag;
  audit: AuditCall;
}

const OWNER_PROFILES = new Set<SshConnectProfile>([
  "terminal",
  "session",
  "stream",
  "forward",
  "background",
]);

function purposeOf(options?: { purpose?: string }): SshConnectPurpose {
  return options?.purpose || "plugin";
}

// "jump" belongs to core's own jump chain; anyone else gets background.
function profileOf(options?: { profile?: string }): SshConnectProfile {
  const profile = options?.profile as SshConnectProfile | undefined;
  return profile && OWNER_PROFILES.has(profile) ? profile : "background";
}

function describe(host: number | SshConnectHost): string {
  return `host ${typeof host === "number" ? host : host.id}`;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function savedIdOf(target: HostTarget): number | undefined {
  return typeof target.host === "number" ? target.host : target.savedId;
}

/**
 * A host object built by hand has no syncId or connection origin, so a relay
 * through the linked server could not claim it and it would connect straight
 * from here. Those fields come from the saved host.
 */
async function withOrigin(
  host: number | SshConnectHost,
  userId: string,
): Promise<number | SshConnectHost> {
  if (typeof host === "number") return host;
  if (host.syncId !== undefined && host.connectionOrigin !== undefined) {
    return host;
  }
  if (!Number.isSafeInteger(host.id) || host.id <= 0) return host;
  const { resolveHostOrigin } = await import("../host-resolver.js");
  const origin = await resolveHostOrigin(host.id, userId).catch(() => null);
  if (!origin) return host;
  return {
    ...host,
    syncId: origin.syncId,
    connectionOrigin: origin.connectionOrigin,
    localOnly: origin.localOnly,
    userId: host.userId ?? origin.userId,
  };
}

// Per owner and acting user: a pooled connection skips auth, so a shared
// host's recipient must never reuse the owner's or another user's.
export function poolKeyFor(
  owner: string,
  pool: string,
  host: SshConnectHost,
  userId: string,
): string {
  return `${pool}:${owner}:${userId}:${host.userId}:${host.ip}:${host.port}:${host.username}${
    host.useSocks5 ? `:socks5:${host.socks5Host}:${host.socks5Port}` : ""
  }`;
}

/** Throws the way connectHost does when the connect rules refuse. */
async function assertPooledUseAllowed(
  owner: string,
  host: SshConnectHost,
  userId: string,
  options: { purpose?: string; profile?: string },
): Promise<void> {
  const { assertConnectAllowed, ConnectPolicyError } =
    await import("../connect-policy.js");
  try {
    await assertConnectAllowed({
      userId,
      hostId: host.id,
      protocol: "ssh",
      purpose: String(purposeOf(options)),
      profile: profileOf(options),
      interactive: false,
      origin: owner,
    });
  } catch (error) {
    if (!(error instanceof ConnectPolicyError)) throw error;
    const { SshConnectError } = await import("./connect-host.js");
    const { requestTab, requestKind } = error.result;
    throw new SshConnectError({
      status: "error",
      code: error.code,
      message: error.message,
      ...(requestTab ? { requestTab } : {}),
      ...(requestKind ? { requestKind } : {}),
    });
  }
}

export type HostConnections = ReturnType<typeof createHostConnections>;

export function createHostConnections({ owner, bag, audit }: Deps) {
  const open = new Set<() => void>();
  // Pool key -> host id, so dropPooled can find a host's keys after its
  // address changed.
  const poolKeys = new Map<string, number>();

  bag.add(async () => {
    for (const dispose of [...open]) dispose();
    open.clear();
    if (poolKeys.size > 0) {
      const { connectionPool } = await import("../ssh-connection-pool.js");
      for (const key of poolKeys.keys()) {
        connectionPool.clearKeyConnections(key);
      }
      poolKeys.clear();
    }
  }, "SSH connections");

  /** Closes with the owner unless it ends sooner. Returns the way to end it. */
  const track = (client: Client, end: () => void): (() => void) => {
    const dispose = () => {
      open.delete(dispose);
      end();
    };
    open.add(dispose);
    client.once("close", () => open.delete(dispose));
    return dispose;
  };

  const connect = async (
    target: HostTarget,
    options?: PluginSshConnectOptions,
  ): Promise<HostConnection> => {
    const { userId } = target;
    const { connectHost } = await import("./connect-host.js");
    try {
      const connection = await connectHost(
        await withOrigin(target.host, userId),
        {
          userId,
          purpose: purposeOf(options),
          profile: profileOf(options),
          origin: owner,
          timeoutMs: options?.timeoutMs,
          prompt: options?.prompt,
          overrides: options?.overrides as Partial<MutableConnectConfig>,
          sock: options?.sock as MutableConnectConfig["sock"],
        },
      );
      await audit("ssh_connect", describe(target.host), { success: true });
      const savedId = savedIdOf(target);
      if (Number.isInteger(savedId) && savedId > 0) {
        hostStatus.reportLogin(savedId, { ok: true });
      }
      return {
        client: connection.client,
        jumpClient: connection.jumpClient,
        host: connection.host,
        dispose: track(connection.client, connection.dispose),
      };
    } catch (error) {
      await audit("ssh_connect", describe(target.host), {
        success: false,
        errorMessage: messageOf(error),
      });
      throw error;
    }
  };

  return {
    connect,

    exec: async (
      target: HostTarget,
      command: string,
      options?: PluginSshExecOptions,
    ): Promise<PluginSshExecResult> => {
      const connection = await connect(target, {
        ...options,
        purpose: options?.purpose ?? "exec",
        timeoutMs: undefined,
      });
      const details = `${describe(target.host)}: command run`;
      const started = Date.now();
      const captured = (code: number | null, stderr: string) =>
        recordExec({
          plugin: owner,
          hostId: hostIdOf(target.host),
          command: String(command),
          code,
          stderr,
          ms: Date.now() - started,
          via: "exec",
        });
      try {
        const { runExec } = await import("./run-exec.js");
        const result = await runExec(
          connection.client as never,
          command,
          options,
        );
        await audit("ssh_exec", details, { success: true });
        captured(result.code, result.stderr);
        return result;
      } catch (error) {
        const errorMessage = messageOf(error);
        await audit("ssh_exec", details, { success: false, errorMessage });
        captured(null, errorMessage);
        throw error;
      } finally {
        connection.dispose();
      }
    },

    withConnection: async <T>(
      target: HostTarget,
      options: PluginSshConnectOptions & { pool: string },
      fn: (client: Client) => Promise<T>,
    ): Promise<T> => {
      const { userId } = target;
      const { resolveConnectHost } = await import("./connect-host.js");
      const host = await resolveConnectHost(
        await withOrigin(target.host, userId),
        userId,
      );
      // A reused connection skips the connect pipeline, so ask the connect
      // policy on every use or an expired grant would keep working.
      await assertPooledUseAllowed(owner, host, userId, options);
      const key = poolKeyFor(owner, options.pool, host, userId);
      poolKeys.set(key, host.id);
      const { withConnection } = await import("../ssh-connection-pool.js");
      return withConnection(
        key,
        async () =>
          (await connect({ host, userId, savedId: host.id }, options)).client,
        fn,
      );
    },

    jumpChain: async (
      jumpHosts: Array<{ hostId: number }>,
      userId: string,
      prompt?: PluginSshPromptChannel,
    ): Promise<{ client: Client; dispose: () => void }> => {
      const { createJumpHostChain } = await import("../jump-host-chain.js");
      const client = await createJumpHostChain(
        jumpHosts,
        userId,
        prompt as Parameters<typeof createJumpHostChain>[2],
      );
      const details = `jump chain of ${jumpHosts.length} hop(s)`;
      if (!client) {
        const errorMessage = "Jump host chain could not be established";
        await audit("ssh_jump_chain", details, {
          success: false,
          errorMessage,
        });
        throw new Error(errorMessage);
      }
      await audit("ssh_jump_chain", details, { success: true });
      return { client, dispose: track(client, () => client.end()) };
    },

    dropPooled: (pool: string, hostId: number): void => {
      const keys = [...poolKeys.entries()]
        .filter(([key, id]) => id === hostId && key.startsWith(`${pool}:`))
        .map(([key]) => key);
      if (keys.length === 0) return;
      for (const key of keys) poolKeys.delete(key);
      void import("../ssh-connection-pool.js").then(({ connectionPool }) => {
        for (const key of keys) connectionPool.clearKeyConnections(key);
      });
    },

    /** The host with its secrets, as this user may connect to it. */
    resolveHost: async (
      hostId: number,
      userId: string,
      options?: { syncId?: string | null; allowMissingLogin?: boolean },
    ): Promise<SshConnectHost | null> => {
      const { resolveHostById, resolveHostBySyncId } =
        await import("../host-resolver.js");
      const allowMissingLogin = options?.allowMissingLogin === true;
      const resolved = options?.syncId
        ? await resolveHostBySyncId(options.syncId, userId, {
            allowMissingLogin,
          })
        : await resolveHostById(hostId, userId, { allowMissingLogin });
      await audit("ssh_resolve_host", describe(hostId), {
        success: !!resolved,
        errorMessage: resolved ? undefined : "Host not found",
      });
      return resolved as unknown as SshConnectHost | null;
    },

    prepare: async (target: HostTarget, options: PrepareOptions) => {
      const host = target.host as SshConnectHost;
      const { buildConnectConfig } = await import("./build-connect-config.js");
      const built = await buildConnectConfig(host, {
        userId: target.userId,
        purpose: purposeOf(options),
        profile: profileOf(options),
        client: options.client as never,
        serverHostId: options.serverHostId,
        log: options.log,
        interactive: options.interactive,
        origin: owner,
        hostKeySocket: (options.hostKeySocket ?? null) as never,
      });
      await audit("ssh_prepare", describe(host), {
        success: built.outcome.status === "ready",
        errorMessage:
          built.outcome.status === "ready" ? undefined : built.outcome.message,
      });
      const { provider } = built;
      return {
        config: built.config,
        outcome: built.outcome,
        authType: provider?.type ?? null,
        onBanner: provider?.onBanner
          ? (banner: string) => provider.onBanner!(banner, host, built.env)
          : undefined,
        onAuthFailed: provider?.onAuthFailed
          ? (context: SshAuthFailureContext) =>
              provider.onAuthFailed!(host, built.env, context)
          : undefined,
      };
    },

    openTransport: async (
      target: HostTarget,
      config: MutableConnectConfig,
      options?: OpenTransportOptions,
    ) => {
      const host = (await withOrigin(
        target.host,
        target.userId,
      )) as SshConnectHost;
      const { openSshTransport } = await import("./transport.js");
      let opened: Awaited<ReturnType<typeof openSshTransport>>;
      try {
        opened = await openSshTransport(host, config, options);
      } catch (error) {
        await audit("ssh_open_transport", describe(host), {
          success: false,
          errorMessage: messageOf(error),
        });
        throw error;
      }
      await audit("ssh_open_transport", describe(host), { success: true });
      const { jumpClient } = opened;
      if (jumpClient) track(jumpClient, () => jumpClient.end());
      return opened;
    },

    startInteraction: async (
      interaction: string,
      request: StartInteractionRequest,
      userId: string,
    ): Promise<void> => {
      ensureCoreSshAuthProviders();
      const { PermissionManager } =
        await import("../../utils/permission-manager.js");
      const access = await PermissionManager.getInstance().canAccessHost(
        userId,
        request.hostId,
        "connect",
      );
      if (!access.hasAccess) {
        await audit("ssh_start_interaction", describe(request.hostId), {
          success: false,
          errorMessage: "Host not found",
        });
        throw new PluginSshInteractionError("Host not found");
      }
      const { createCurrentHostResolutionRepository } =
        await import("../../database/repositories/factory.js");
      const host = await createCurrentHostResolutionRepository().findHostById(
        request.hostId,
        userId,
      );
      if (!host) throw new PluginSshInteractionError("Host not found");

      const own = getSshAuthProvider(host.authType as string);
      const provider =
        own?.interaction === interaction && own.startInteraction
          ? own
          : listSshAuthProviders().find(
              (candidate) =>
                candidate.interaction === interaction &&
                candidate.startInteraction,
            );
      if (!provider?.startInteraction) {
        throw new PluginSshInteractionError(
          `No enabled provider handles ${interaction} sign-in`,
        );
      }
      await audit("ssh_start_interaction", describe(request.hostId), {
        success: true,
      });
      await provider.startInteraction({
        userId,
        hostId: request.hostId,
        host: {
          name: host.name as string | null,
          ip: host.ip as string,
          username: host.username as string,
        },
        socket: request.socket as never,
        requestOrigin: request.requestOrigin,
        payload: request.payload ?? {},
      });
    },

    cancelInteraction: async (
      interaction: string,
      request: { hostId?: number; requestId?: string },
      userId: string,
    ): Promise<void> => {
      ensureCoreSshAuthProviders();
      for (const provider of listSshAuthProviders()) {
        if (provider.interaction !== interaction) continue;
        if (!provider.cancelInteraction) continue;
        await provider.cancelInteraction({ userId, ...request });
      }
    },
  };
}

/** Questions about auth types that need no user and no connection. */
export const sshAuthTypes = {
  classifyKeyboardInteractive: (
    round: Parameters<typeof classifyKeyboardInteractive>[0],
    host: SshConnectHost,
  ) => {
    ensureCoreSshAuthProviders();
    const result = classifyKeyboardInteractive(round, host);
    if (!(result instanceof Promise)) return result;
    // Read without awaiting, it is the answer without plugin processes;
    // awaiting gives the full one.
    return Object.assign(result, classifyKeyboardInteractiveNow(round, host));
  },

  /** Stored password for password prompts, empty for the rest. */
  autoResponses: (
    prompts: Array<{ prompt: string }>,
    password: string | null | undefined,
  ): string[] =>
    prompts.map((p) =>
      /password/i.test(p.prompt) && password ? password : "",
    ),

  /** Whether an auth type carries a secret (drives "auth_required" flows). */
  requiresSecret: (authType: string): boolean => {
    ensureCoreSshAuthProviders();
    return !!getSshAuthProvider(authType)?.requiresSecret;
  },

  /** Whether an auth type can connect unattended, for polling. */
  supportsBackground: (authType: string): boolean => {
    ensureCoreSshAuthProviders();
    const provider = getSshAuthProvider(authType);
    return !!provider && provider.supportsBackground !== false;
  },
};
