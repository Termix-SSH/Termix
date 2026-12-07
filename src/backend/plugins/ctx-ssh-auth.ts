/**
 * ctx.ssh and ctx.auth.
 *
 * ctx.ssh is a thin, capability-checked door onto core's connect pipeline.
 * ctx.auth registers login methods, second factors and SSH auth types into
 * core's registries, scoped to the plugin's manifest and its disposable bag.
 */

import type {
  PluginAuth,
  PluginVerifiedIdentity,
  PluginSsh,
  PluginSshConnectOptions,
  PluginSshHost,
} from "@termix-ssh/plugin-sdk/backend";
import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";
import {
  LoginMethodError,
  PluginSshInteractionError,
} from "@termix-ssh/plugin-sdk/backend";
import {
  assertCapability,
  capabilityRefused,
  hasCachedCapability,
  hasCapability,
  warmPluginGrants,
} from "./permissions.js";
import { randomBytes } from "node:crypto";
import { getActor, getActorSessionId } from "./actor.js";
import type { DisposableBag } from "./disposables.js";
import { redactHostSecrets } from "./ctx-hosts.js";
import { issueUserToken } from "./ctx-users.js";
import { hostStatus } from "./host-status-provider.js";
import { probeHost } from "./ctx-probe.js";
import { hostIdOf, recordExec } from "./exec-capture.js";
import {
  getSshAuthProvider,
  listSshAuthProviders,
  registerKeyboardInteractiveInterceptor,
  registerSshAuthProvider,
} from "../hosts/connect/auth-provider-registry.js";
import {
  classifyKeyboardInteractive,
  classifyKeyboardInteractiveNow,
} from "../hosts/connect/keyboard-interactive.js";
import { ensureCoreSshAuthProviders } from "../hosts/connect/core-providers.js";
import {
  getLoginMethod,
  listSecondFactors,
  registerLoginMethod,
  registerSecondFactor,
  registerWebAuthnCeremony,
} from "../auth/registry.js";
import {
  checkLoginFields,
  checkSecondFactorPrompt,
} from "../auth/login-descriptors.js";
import { provideAuthPolicy } from "../auth/policy.js";
import { provideSshTransport } from "../hosts/connect/transport-providers.js";
import type { VerifiedIdentity } from "../auth/types.js";
import { safeRedirect } from "../auth/logout-redirect.js";
import type {
  MutableConnectConfig,
  SshAuthProvider,
  SshConnectHost,
  SshConnectProfile,
  SshConnectPurpose,
} from "../hosts/connect/types.js";
import { answeredSync } from "./api1-sync.js";

/** Set by core's plugin process bridge on hooks that answer with Promises. */
function isRemote(hooks: object): boolean {
  return (hooks as { remote?: unknown }).remote === true;
}

type AuditFn = (
  action: string,
  details: string,
  outcome: { success: boolean; errorMessage?: string },
) => Promise<void>;

interface Deps {
  manifest: PluginManifest;
  bag: DisposableBag;
  audit: AuditFn;
}

const PLUGIN_PROFILES = new Set<SshConnectProfile>([
  "terminal",
  "session",
  "stream",
  "forward",
  "background",
]);

function purposeOf(options?: { purpose?: string }): SshConnectPurpose {
  return options?.purpose || "plugin";
}

// "jump" belongs to core's own jump chain; a plugin gets background.
function profileOf(options?: { profile?: string }): SshConnectProfile {
  const profile = options?.profile as SshConnectProfile | undefined;
  return profile && PLUGIN_PROFILES.has(profile) ? profile : "background";
}

/**
 * The user a connection runs as: the actor, or for a host core resolved
 * earlier, the user it was resolved for. A host object's own userId is plugin
 * data and is never believed, or a plugin could borrow another user's jump
 * hosts and stored credentials by naming them.
 */
function actingUser(resolvedFor?: string): string {
  const actor = getActor() ?? resolvedFor;
  if (actor) return actor;
  throw new Error(
    "ctx.ssh needs an acting user: call it inside a request or ctx.asUser",
  );
}

/**
 * A host core handed out carries this opaque ref, so a copy that crossed a
 * process boundary (a sandboxed plugin) still maps back to its stored login.
 */
export const HOST_REF_FIELD = "hostRef";
const MAX_HOST_REFS = 10_000;

function describeHost(host: number | PluginSshHost): string {
  return typeof host === "number" ? `host ${host}` : `host ${host.id}`;
}

const OVERRIDE_FIELDS = [
  "password",
  "key",
  "privateKey",
  "keyPassword",
  "passphrase",
] as const;

/**
 * A secret the plugin set on its copy (a password the user just typed) wins
 * over the stored one; everything else comes from what core resolved.
 */
function withOverrides(
  resolved: SshConnectHost,
  given: PluginSshHost,
): SshConnectHost {
  if (given === (resolved as unknown)) return resolved;
  const source = given as unknown as Record<string, unknown>;
  const set = OVERRIDE_FIELDS.filter(
    (field) => typeof source[field] === "string" && source[field] !== "",
  );
  if (set.length === 0) return resolved;
  const merged = { ...resolved } as unknown as Record<string, unknown>;
  for (const field of set) merged[field] = source[field];
  if (typeof source.authType === "string") merged.authType = source.authType;
  return merged as unknown as SshConnectHost;
}

export function createPluginSsh({ manifest, bag, audit }: Deps): PluginSsh {
  const pluginId = manifest.id;
  const declared = manifest.capabilities;
  const open = new Set<() => void>();
  // Pool key -> host id, so dropPooled can find a host's keys after its
  // address changed.
  const poolKeys = new Map<string, number>();

  bag.add(async () => {
    for (const dispose of [...open]) dispose();
    open.clear();
    if (poolKeys.size > 0) {
      const { connectionPool } =
        await import("../hosts/ssh-connection-pool.js");
      for (const key of poolKeys.keys()) {
        connectionPool.clearKeyConnections(key);
      }
      poolKeys.clear();
    }
  }, "SSH connections");

  const checkSsh = async (withCredentials: boolean) => {
    await assertCapability(pluginId, "ssh:connect", declared);
    if (withCredentials) {
      await assertCapability(pluginId, "credentials:use", declared);
    }
  };

  // Hosts core resolved, keyed by the redacted copy the plugin was given, so
  // handing that copy back to connect still connects with the real secrets.
  const resolvedHosts = new WeakMap<
    object,
    { host: SshConnectHost; userId: string }
  >();

  // Plugins often copy a host before connecting ({ ...host, port }). Spread
  // copies enumerable symbol keys, so the copy keeps this tag. Its value is an
  // opaque token, not the host, so the secrets stay out of the plugin's reach.
  const tag = Symbol("resolvedHost");
  const tokens = new WeakMap<
    object,
    { host: SshConnectHost; userId: string }
  >();

  // The same mapping by a random string, which survives being copied into
  // and out of a plugin process. Only good for the user it was resolved for.
  const refs = new Map<string, { host: SshConnectHost; userId: string }>();

  const remember = (key: object, host: SshConnectHost, userId: string) => {
    const entry = { host, userId };
    resolvedHosts.set(key, entry);
    const token = Object.freeze({});
    tokens.set(token, entry);
    const ref = randomBytes(16).toString("base64url");
    refs.set(ref, entry);
    while (refs.size > MAX_HOST_REFS) {
      refs.delete(refs.keys().next().value as string);
    }
    if (Object.isExtensible(key)) {
      Object.defineProperty(key, tag, {
        value: token,
        enumerable: true,
        configurable: true,
      });
      Object.defineProperty(key, HOST_REF_FIELD, {
        value: ref,
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
  };

  const lookup = (host: object) => {
    const known = resolvedHosts.get(host);
    if (known) return known;
    const token = (host as Record<symbol, unknown>)[tag];
    if (token && typeof token === "object") return tokens.get(token as object);
    const ref = (host as Record<string, unknown>)[HOST_REF_FIELD];
    if (typeof ref !== "string") return undefined;
    const entry = refs.get(ref);
    if (!entry) return undefined;
    const actor = getActor();
    return !actor || actor === entry.userId ? entry : undefined;
  };

  const handOut = (host: SshConnectHost, userId: string): PluginSshHost => {
    const redacted = redactHostSecrets(
      host as unknown as Record<string, unknown>,
    ) as unknown as PluginSshHost;
    remember(redacted, host, userId);
    return redacted;
  };

  /** The acting user for a call about this host. */
  const userFor = (host: number | PluginSshHost | undefined): string =>
    actingUser(
      host && typeof host === "object" ? lookup(host)?.userId : undefined,
    );

  /**
   * A host for core's pipeline. An id stays an id (core resolves it with an
   * access check). An object core handed out maps back to what core resolved;
   * any other object is the plugin's own, so it runs as the actor.
   */
  const toConnectHost = (
    host: number | PluginSshHost,
    userId: string,
  ): number | SshConnectHost => {
    if (typeof host === "number") return host;
    const known = lookup(host);
    if (known) return withOverrides(known.host, host);
    return { ...(host as unknown as SshConnectHost), userId };
  };

  /**
   * A host object the plugin built itself has no syncId or connection
   * origin, so a relay through the linked server could not claim it and it
   * would connect straight from here. Those fields come from the saved host.
   */
  const withOrigin = async (
    target: number | SshConnectHost,
    userId: string,
  ): Promise<number | SshConnectHost> => {
    if (typeof target === "number") return target;
    if (target.syncId !== undefined && target.connectionOrigin !== undefined)
      return target;
    const id = target.id;
    if (!Number.isSafeInteger(id) || id <= 0) return target;
    const { resolveHostOrigin } = await import("../hosts/host-resolver.js");
    const origin = await resolveHostOrigin(id, userId).catch(() => null);
    if (!origin) return target;
    return {
      ...target,
      syncId: origin.syncId,
      connectionOrigin: origin.connectionOrigin,
      localOnly: origin.localOnly,
      userId: target.userId ?? origin.userId,
    };
  };

  /** A working login to a saved host core resolved marks it online. */
  const reportLogin = (host: number | PluginSshHost) => {
    const hostId = typeof host === "number" ? host : lookup(host)?.host.id;
    if (!Number.isInteger(hostId) || hostId <= 0) return;
    hostStatus.reportLogin(hostId, { ok: true });
  };

  /** Checks, connects and audits one new connection. */
  const connectOnce = async (
    host: number | PluginSshHost,
    options?: PluginSshConnectOptions,
  ) => {
    try {
      await checkSsh(true);
    } catch (error) {
      await audit("ssh_connect", describeHost(host), {
        success: false,
        errorMessage: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }

    let userId: string;
    try {
      userId = userFor(host);
    } catch (error) {
      await audit("ssh_connect", describeHost(host), {
        success: false,
        errorMessage: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
    const { connectHost } = await import("../hosts/connect/connect-host.js");
    try {
      const connection = await connectHost(
        await withOrigin(toConnectHost(host, userId), userId),
        {
          userId,
          purpose: purposeOf(options),
          profile: profileOf(options),
          origin: pluginId,
          timeoutMs: options?.timeoutMs,
          prompt: options?.prompt,
          overrides: options?.overrides as Partial<MutableConnectConfig>,
          sock: options?.sock as MutableConnectConfig["sock"],
        },
      );
      await audit("ssh_connect", describeHost(host), { success: true });
      reportLogin(host);

      const dispose = () => {
        open.delete(dispose);
        connection.dispose();
      };
      open.add(dispose);
      connection.client.once("close", () => open.delete(dispose));
      return {
        ...connection,
        host: handOut(connection.host as SshConnectHost, userId),
        dispose,
      };
    } catch (error) {
      await audit("ssh_connect", describeHost(host), {
        success: false,
        errorMessage: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  };

  // Per plugin and acting user: a pooled connection skips auth, so a shared
  // host's recipient must never reuse the owner's or another user's.
  const keyFor = (pool: string, host: PluginSshHost, actor: string) =>
    `${pool}:${pluginId}:${actor}:${host.userId}:${host.ip}:${host.port}:${host.username}${
      host.useSocks5 ? `:socks5:${host.socks5Host}:${host.socks5Port}` : ""
    }`;
  const poolKey = (pool: string, host: PluginSshHost) => {
    let actor = "";
    try {
      actor = userFor(host);
    } catch {
      // no acting user, the key still names the plugin and host
    }
    return keyFor(pool, host, actor);
  };

  return {
    transports: {
      provide: (provider) => {
        if (!declared.includes("ssh:transport")) {
          throw capabilityRefused(pluginId, "ssh:transport");
        }
        const remove = provideSshTransport(pluginId, provider);
        void audit(
          "ssh_transport_provide",
          `${pluginId} carries host connections`,
          {
            success: true,
          },
        );
        const drop = bag.add(remove, "ssh transport");
        return () => {
          drop();
          remove();
        };
      },
    },
    probe: async (hostId, probeOptions) => {
      await assertCapability(pluginId, "ssh:connect", declared);
      if (!Number.isInteger(hostId) || hostId <= 0) return false;
      return probeHost(hostId, probeOptions);
    },
    connect: async (host, options) => {
      const connection = await connectOnce(host, options);
      return {
        client: connection.client as never,
        jumpClient: connection.jumpClient as never,
        host: connection.host,
        dispose: connection.dispose,
      };
    },

    exec: async (host, command, execOptions) => {
      const connection = await connectOnce(host, {
        ...execOptions,
        purpose: execOptions?.purpose ?? "exec",
        timeoutMs: undefined,
      });
      const details = `${describeHost(host)}: command run`;
      const started = Date.now();
      try {
        const { runExec } = await import("./ctx-ssh-exec.js");
        const result = await runExec(
          connection.client as never,
          command,
          execOptions,
        );
        await audit("ssh_exec", details, { success: true });
        recordExec({
          plugin: pluginId,
          hostId: hostIdOf(host),
          command,
          code: result.code,
          stderr: result.stderr,
          ms: Date.now() - started,
          via: "exec",
        });
        return result;
      } catch (error) {
        await audit("ssh_exec", details, {
          success: false,
          errorMessage: error instanceof Error ? error.message : String(error),
        });
        recordExec({
          plugin: pluginId,
          hostId: hostIdOf(host),
          command: String(command),
          code: null,
          stderr: error instanceof Error ? error.message : String(error),
          ms: Date.now() - started,
          via: "exec",
        });
        throw error;
      } finally {
        connection.dispose();
      }
    },

    withConnection: async (host, options, fn) => {
      await checkSsh(true);
      const { resolveConnectHost } =
        await import("../hosts/connect/connect-host.js");
      const userId = userFor(host);
      const resolved = await resolveConnectHost(
        await withOrigin(toConnectHost(host, userId), userId),
        userId,
      );
      remember(resolved, resolved, userId);
      // A reused connection skips the connect pipeline, so ask the connect
      // policy on every use or an expired grant would keep working.
      const { assertConnectAllowed, ConnectPolicyError } =
        await import("../hosts/connect-policy.js");
      try {
        await assertConnectAllowed({
          userId,
          hostId: resolved.id,
          protocol: "ssh",
          purpose: String(purposeOf(options)),
          profile: profileOf(options),
          interactive: false,
          origin: pluginId,
        });
      } catch (error) {
        if (!(error instanceof ConnectPolicyError)) throw error;
        const { SshConnectError } =
          await import("../hosts/connect/connect-host.js");
        throw new SshConnectError({
          status: "error",
          code: error.code,
          message: error.message,
          ...(error.result.requestTab
            ? { requestTab: error.result.requestTab }
            : {}),
          ...(error.result.requestKind
            ? { requestKind: error.result.requestKind }
            : {}),
        });
      }
      const key = keyFor(options.pool, resolved as PluginSshHost, userId);
      poolKeys.set(key, resolved.id);
      const { withConnection } =
        await import("../hosts/ssh-connection-pool.js");
      return withConnection(
        key,
        async () =>
          (await connectOnce(resolved as PluginSshHost, options)).client,
        (client) => fn(client as never),
      );
    },

    jumpChain: async (jumpHosts, chainOptions) => {
      await checkSsh(true);
      const userId = userFor(chainOptions?.forHost);
      const { createJumpHostChain } =
        await import("../hosts/jump-host-chain.js");
      const client = await createJumpHostChain(
        jumpHosts,
        userId,
        chainOptions?.prompt as Parameters<typeof createJumpHostChain>[2],
      );
      const details = `jump chain of ${jumpHosts.length} hop(s)`;
      if (!client) {
        await audit("ssh_jump_chain", details, {
          success: false,
          errorMessage: "Jump host chain could not be established",
        });
        throw new Error("Jump host chain could not be established");
      }
      await audit("ssh_jump_chain", details, { success: true });
      const dispose = () => {
        open.delete(dispose);
        client.end();
      };
      open.add(dispose);
      client.once("close", () => open.delete(dispose));
      // A jump chain ends at a forwarding client, not a single resolved SSH
      // host: report the caller's own host if it gave one, else the last hop.
      const host: PluginSshHost = chainOptions?.forHost
        ? (redactHostSecrets(
            chainOptions.forHost as unknown as Record<string, unknown>,
          ) as unknown as PluginSshHost)
        : {
            id: jumpHosts[jumpHosts.length - 1]?.hostId ?? 0,
            ip: "",
            port: 22,
            username: "",
          };
      return { client: client as never, jumpClient: null, host, dispose };
    },

    poolKey: answeredSync<PluginSsh["poolKey"]>(poolKey),

    dropPooled: (pool, hostId) => {
      const keys = [...poolKeys.entries()]
        .filter(([key, id]) => id === hostId && key.startsWith(`${pool}:`))
        .map(([key]) => key);
      if (keys.length === 0) return;
      for (const key of keys) poolKeys.delete(key);
      void import("../hosts/ssh-connection-pool.js").then(
        ({ connectionPool }) => {
          for (const key of keys) connectionPool.clearKeyConnections(key);
        },
      );
    },

    resolveHost: async (hostId, options) => {
      await checkSsh(true);
      const userId = actingUser();
      const { resolveHostById, resolveHostBySyncId } =
        await import("../hosts/host-resolver.js");
      // Not in the SDK types yet; plugins pass it through a cast.
      const allowMissingLogin =
        (options as { allowMissingLogin?: unknown } | undefined)
          ?.allowMissingLogin === true;
      const resolved = options?.syncId
        ? await resolveHostBySyncId(options.syncId, userId, {
            allowMissingLogin,
          })
        : await resolveHostById(hostId, userId, { allowMissingLogin });
      await audit("ssh_resolve_host", describeHost(hostId), {
        success: !!resolved,
        errorMessage: resolved ? undefined : "Host not found",
      });
      if (!resolved) return null;
      // The secrets only go to a plugin that declared it reads them.
      if (await hasCapability(pluginId, "credentials:read", declared)) {
        await audit("credentials_read", describeHost(hostId), {
          success: true,
        });
        const full = resolved as unknown as SshConnectHost;
        remember(full, full, userId);
        return full as unknown as PluginSshHost;
      }
      return handOut(resolved as unknown as SshConnectHost, userId);
    },

    // The config it returns carries the password and private key, so it
    // needs credentials:read on top of the connect pair.
    prepare: async (host, options) => {
      await checkSsh(true);
      await assertCapability(pluginId, "credentials:read", declared);
      const userId = userFor(host);
      const target = toConnectHost(host, userId) as SshConnectHost;
      const { buildConnectConfig } =
        await import("../hosts/connect/build-connect-config.js");
      const built = await buildConnectConfig(target, {
        userId,
        purpose: purposeOf(options),
        profile: profileOf(options),
        client: options.client as never,
        serverHostId: options.serverHostId,
        log: options.log,
        interactive: options.interactive,
        origin: pluginId,
        hostKeySocket: (options.hostKeySocket ?? null) as never,
      });
      await audit("ssh_prepare", describeHost(host), {
        success: built.outcome.status === "ready",
        errorMessage:
          built.outcome.status === "ready" ? undefined : built.outcome.message,
      });
      const provider = built.provider;
      return {
        config: built.config,
        outcome: built.outcome,
        authType: provider?.type ?? null,
        onBanner: provider?.onBanner
          ? (banner: string) =>
              provider.onBanner!(banner, target, built.env) as never
          : undefined,
        onAuthFailed: provider?.onAuthFailed
          ? (context) => provider.onAuthFailed!(target, built.env, context)
          : undefined,
      };
    },

    openTransport: async (host, config, transportOptions) => {
      await checkSsh(true);
      const userId = userFor(host);
      const target = (await withOrigin(
        toConnectHost(host, userId),
        userId,
      )) as SshConnectHost;
      const { openSshTransport } =
        await import("../hosts/connect/transport.js");
      let opened: Awaited<ReturnType<typeof openSshTransport>>;
      try {
        opened = await openSshTransport(
          target,
          config as MutableConnectConfig,
          transportOptions,
        );
      } catch (error) {
        await audit("ssh_open_transport", describeHost(host), {
          success: false,
          errorMessage: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
      await audit("ssh_open_transport", describeHost(host), { success: true });
      if (opened.jumpClient) {
        const jumpClient = opened.jumpClient;
        const dispose = () => {
          open.delete(dispose);
          jumpClient.end();
        };
        open.add(dispose);
        jumpClient.once("close", () => open.delete(dispose));
      }
      return opened;
    },

    startInteraction: async (interaction, request) => {
      await checkSsh(true);
      const userId = actingUser();
      ensureCoreSshAuthProviders();
      const { PermissionManager } =
        await import("../utils/permission-manager.js");
      const access = await PermissionManager.getInstance().canAccessHost(
        userId,
        request.hostId,
        "connect",
      );
      if (!access.hasAccess) {
        await audit("ssh_start_interaction", describeHost(request.hostId), {
          success: false,
          errorMessage: "Host not found",
        });
        throw new PluginSshInteractionError("Host not found");
      }
      const { createCurrentHostResolutionRepository } =
        await import("../database/repositories/factory.js");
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
      await audit("ssh_start_interaction", describeHost(request.hostId), {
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

    cancelInteraction: async (interaction, request) => {
      await checkSsh(false);
      const userId = actingUser();
      ensureCoreSshAuthProviders();
      for (const provider of listSshAuthProviders()) {
        if (provider.interaction !== interaction) continue;
        if (!provider.cancelInteraction) continue;
        await provider.cancelInteraction({ userId, ...request });
      }
    },

    classifyKeyboardInteractive: answeredSync<
      PluginSsh["classifyKeyboardInteractive"]
    >(
      (
        round: Parameters<typeof classifyKeyboardInteractive>[0],
        host: unknown,
      ) => {
        ensureCoreSshAuthProviders();
        const result = classifyKeyboardInteractive(
          round,
          host as SshConnectHost,
        );
        if (!(result instanceof Promise)) return result;
        // API 1 callers read the answer without awaiting it: they get the
        // answer without plugin processes, awaiting gives the full one.
        return Object.assign(
          result,
          classifyKeyboardInteractiveNow(round, host as SshConnectHost),
        );
      },
    ),

    autoResponses: (prompts, password) =>
      prompts.map((p) =>
        /password/i.test(p.prompt) && password ? password : "",
      ),

    requiresSecret: answeredSync<PluginSsh["requiresSecret"]>(
      (authType: string) => {
        ensureCoreSshAuthProviders();
        return !!getSshAuthProvider(authType)?.requiresSecret;
      },
    ),

    supportsBackground: answeredSync<PluginSsh["supportsBackground"]>(
      (authType: string) => {
        ensureCoreSshAuthProviders();
        const provider = getSshAuthProvider(authType);
        return !!provider && provider.supportsBackground !== false;
      },
    ),
  };
}

/** Marks a login's session with the method that made it, for its sign out. */
export function withMethod(
  identity: VerifiedIdentity,
  methodId: string,
): VerifiedIdentity {
  return identity.externalSession
    ? {
        ...identity,
        externalSession: { ...identity.externalSession, methodId },
      }
    : identity;
}

/**
 * Turns what a plugin method returned into core's identity. Only the fields
 * the SDK documents are copied, so a plugin cannot set core-only extras, and
 * its rate limit key is kept apart from core's and other plugins'.
 */
export function toCoreIdentity(
  pluginId: string,
  identity: PluginVerifiedIdentity,
): VerifiedIdentity {
  if (identity.kind === "user") {
    return {
      kind: "user",
      userId: identity.userId,
      mfaSatisfied: identity.mfaSatisfied,
      password: identity.password,
      returnTo: identity.returnTo,
      rememberMe: identity.rememberMe,
    };
  }
  return {
    kind: "external",
    provider: identity.provider,
    subject: identity.subject,
    email: identity.email,
    name: identity.name,
    groups: identity.groups,
    isAdmin: identity.isAdmin,
    allowedUsers: identity.allowedUsers,
    mfaSatisfied: identity.mfaSatisfied,
    returnTo: identity.returnTo,
    rememberMe: identity.rememberMe,
    legacyIdentifier: identity.legacy?.identifier,
    externalSession: identity.logoutClaims
      ? {
          providerId: identity.logoutClaims.providerId ?? null,
          sub: identity.logoutClaims.sub ?? null,
          sid: identity.logoutClaims.sid ?? null,
        }
      : null,
    roleSync: identity.roles
      ? {
          desired: [...identity.roles.desired],
          managed: [...identity.roles.managed],
        }
      : undefined,
    rateLimitUsername: identity.rateLimitKey
      ? rateLimitKeyFor(pluginId, identity.rateLimitKey)
      : undefined,
  };
}

function rateLimitKeyFor(pluginId: string, key: string): string {
  return `plugin:${pluginId}:${key}`;
}

export function createPluginAuth({ manifest, bag, audit }: Deps): PluginAuth {
  const pluginId = manifest.id;
  const declared = manifest.capabilities;
  const contributes = manifest.contributes?.auth ?? {};

  // Registration is synchronous so a plugin can call it inline in activate,
  // like ctx.http.router. The declaration is checked here; the grant is
  // checked on every call into what was registered.
  const requireDeclared = (
    list: string[] | undefined,
    id: string,
    field: string,
  ) => {
    if (!declared.includes("auth:provide")) {
      throw capabilityRefused(pluginId, "auth:provide");
    }
    if (!list?.includes(id)) {
      throw new Error(
        `Plugin ${pluginId} cannot register "${id}": it is not listed in contributes.auth.${field}`,
      );
    }
  };

  const granted = () => assertCapability(pluginId, "auth:provide", declared);
  // ssh2 calls some hooks synchronously, so those answer from the grant
  // cache and do nothing until the grant is confirmed.
  const grantedNow = () =>
    hasCachedCapability(pluginId, "auth:provide", declared);

  const record = (action: string, id: string) =>
    void audit(action, `${pluginId} registered ${id}`, { success: true });

  return {
    registerSshAuthProvider: (provider) => {
      requireDeclared(contributes.sshAuthTypes, provider.type, "sshAuthTypes");
      const wrapped: SshAuthProvider = {
        ...(provider as unknown as SshAuthProvider),
        pluginId,
        prepare: async (config, host, env) => {
          await granted();
          return provider.prepare(
            config,
            host as PluginSshHost,
            env as never,
          ) as never;
        },
      };
      if (provider.onBanner) {
        const onBanner = provider.onBanner;
        wrapped.onBanner = (banner, host, env) =>
          grantedNow()
            ? (onBanner(banner, host as PluginSshHost, env as never) as never)
            : (undefined as never);
      }
      if (provider.onAuthFailed) {
        const onAuthFailed = provider.onAuthFailed;
        wrapped.onAuthFailed = (host, env, context) =>
          grantedNow()
            ? (onAuthFailed(
                host as PluginSshHost,
                env as never,
                context as never,
              ) as never)
            : undefined;
      }
      warmPluginGrants(pluginId);
      ensureCoreSshAuthProviders();
      const disposers = [registerSshAuthProvider(wrapped)];
      if (provider.onKeyboardInteractive) {
        const detect = provider.onKeyboardInteractive;
        disposers.push(
          registerKeyboardInteractiveInterceptor({
            id: `${pluginId}:${provider.type}`,
            pluginId,
            remote: isRemote(provider),
            detect: (round, host) =>
              host.authType === provider.type && grantedNow()
                ? (detect(round, host as PluginSshHost) as never)
                : null,
          }),
        );
      }
      bag.add(
        () => disposers.forEach((dispose) => dispose()),
        `SSH auth type "${provider.type}"`,
      );
      record("auth_register_ssh", provider.type);
    },

    registerKeyboardInteractiveHandler: (handler) => {
      requireDeclared(
        contributes.keyboardInteractive,
        handler.id,
        "keyboardInteractive",
      );
      // Asked inside ssh2's callback, so the grant check reads the cache.
      // A handler in a plugin process answers with Promises. Deactivate
      // removes the handler.
      warmPluginGrants(pluginId);
      const settingsFor = (host: SshConnectHost): Record<string, unknown> =>
        host.pluginSettings?.[pluginId] ?? {};
      type Detected = ReturnType<typeof handler.detect>;
      const named = (detected: Awaited<Detected>) => {
        if (!detected) return null;
        if (detected.kind === "browser") {
          return { ...detected, id: handler.id, label: handler.label };
        }
        return detected;
      };
      ensureCoreSshAuthProviders();
      const dispose = registerKeyboardInteractiveInterceptor({
        id: handler.id,
        pluginId,
        remote: isRemote(handler),
        detect: (round, host) => {
          if (!grantedNow()) return null;
          const detected = handler.detect(
            round,
            host as PluginSshHost,
            settingsFor(host),
          );
          return (
            detected instanceof Promise
              ? detected.then(named)
              : named(detected as Awaited<Detected>)
          ) as never;
        },
        autoAnswerPasswords: handler.autoAnswerPasswords
          ? (host) => {
              if (!grantedNow()) return false;
              const answer = handler.autoAnswerPasswords!(
                host as PluginSshHost,
                settingsFor(host),
              );
              return answer instanceof Promise
                ? answer.then((yes) => yes === true)
                : answer === true;
            }
          : undefined,
      });
      bag.add(dispose, `keyboard-interactive handler "${handler.id}"`);
      record("auth_register_keyboard_interactive", handler.id);
    },

    registerLoginMethod: (method) => {
      requireDeclared(contributes.loginMethods, method.id, "loginMethods");
      if (method.kind === "webauthn" && (!method.options || !method.verify)) {
        throw new Error(
          `Plugin ${pluginId} login method "${method.id}" needs options and verify`,
        );
      }
      {
        const dispose = registerLoginMethod({
          ...method,
          pluginId,
          fields: checkLoginFields(method.fields),
          options: method.options
            ? async (...args) => {
                await granted();
                return method.options!(...args);
              }
            : undefined,
          start: method.start
            ? async (...args) => {
                await granted();
                return method.start!(...args);
              }
            : undefined,
          callback: method.callback
            ? async (...args) => {
                await granted();
                return withMethod(
                  toCoreIdentity(pluginId, await method.callback!(...args)),
                  method.id,
                );
              }
            : undefined,
          verify: method.verify
            ? async (...args) => {
                await granted();
                return withMethod(
                  toCoreIdentity(pluginId, await method.verify!(...args)),
                  method.id,
                );
              }
            : undefined,
          logoutRedirect: method.logoutRedirect
            ? async (session) => {
                await granted();
                return safeRedirect(await method.logoutRedirect!(session));
              }
            : undefined,
        });
        bag.add(dispose, `login method "${method.id}"`);
      }
      record("auth_register_login", method.id);
    },

    registerSecondFactor: (factor) => {
      requireDeclared(contributes.secondFactors, factor.id, "secondFactors");
      {
        const dispose = registerSecondFactor({
          ...factor,
          pluginId,
          prompt: checkSecondFactorPrompt(factor.prompt),
          verify: async (userId, body) => {
            await granted();
            return factor.verify(userId, body);
          },
        });
        bag.add(dispose, `second factor "${factor.id}"`);
      }
      record("auth_register_factor", factor.id);
    },

    registerWebAuthnCeremony: (ceremony) => {
      if (!declared.includes("auth:provide")) {
        throw capabilityRefused(pluginId, "auth:provide");
      }
      if (
        typeof ceremony?.id !== "string" ||
        !/^[a-z][a-z0-9-]{0,63}$/.test(ceremony.id) ||
        (ceremony.type !== "create" && ceremony.type !== "get") ||
        typeof ceremony.options !== "function" ||
        typeof ceremony.finish !== "function"
      ) {
        throw new Error(
          `Plugin ${pluginId} WebAuthn ceremony needs an id, a type and both steps`,
        );
      }
      const dispose = registerWebAuthnCeremony({
        id: ceremony.id,
        type: ceremony.type,
        pluginId,
        options: async (input) => {
          await granted();
          return ceremony.options(input);
        },
        finish: async (input) => {
          await granted();
          return ceremony.finish(input);
        },
      });
      bag.add(dispose, `WebAuthn ceremony "${ceremony.id}"`);
      record("auth_register_ceremony", ceremony.id);
    },

    recordEnrollment: async (userId, factorId) => {
      requireDeclared(contributes.secondFactors, factorId, "secondFactors");
      await granted();
      const { assertSecondFactorEnrollmentAllowed } =
        await import("../auth/core-auth.js");
      assertSecondFactorEnrollmentAllowed();
      const {
        createCurrentSessionRepository,
        createCurrentTrustedDeviceRepository,
        createCurrentUserAuthRepository,
      } = await import("../database/repositories/factory.js");
      await createCurrentUserAuthRepository().recordSecondFactor(
        userId,
        pluginId,
        factorId,
      );
      // A new factor signs the user out everywhere else and forgets trusted
      // devices, so nothing that skipped it before keeps skipping it.
      await createCurrentSessionRepository().revokeAllForUser(
        userId,
        getActor() === userId ? getActorSessionId() : undefined,
      );
      await createCurrentTrustedDeviceRepository().deleteByUserId(userId);
      // The session that set it up may have been a setup only one.
      await createCurrentSessionRepository().clearRestrictionForUser(userId);
      await audit("auth_factor_enrolled", `${factorId} for ${userId}`, {
        success: true,
      });
    },

    removeEnrollment: async (userId, factorId) => {
      requireDeclared(contributes.secondFactors, factorId, "secondFactors");
      await granted();
      const { createCurrentUserAuthRepository } =
        await import("../database/repositories/factory.js");
      await createCurrentUserAuthRepository().removeSecondFactor(
        userId,
        pluginId,
        factorId,
      );
      await audit("auth_factor_removed", `${factorId} for ${userId}`, {
        success: true,
      });
    },

    completeRedirectLogin: async (methodId, req, res) => {
      requireDeclared(contributes.loginMethods, methodId, "loginMethods");
      await granted();
      const method = getLoginMethod(methodId);
      if (!method || method.pluginId !== pluginId) {
        throw new Error(
          `Plugin ${pluginId} has no registered login method "${methodId}"`,
        );
      }
      const { handleRedirectCallback } =
        await import("../database/routes/auth-routes.js");
      await handleRedirectCallback(method, req as never, res as never);
    },

    revokeSessions: async (match) => {
      await granted();
      if (!match.sub && !match.sid) return 0;
      const { AuthManager } = await import("../utils/auth-manager.js");
      const revoked =
        await AuthManager.getInstance().revokeSessionsByExternalSession({
          providerId: match.providerId ?? null,
          sub: match.sub ?? null,
          sid: match.sid ?? null,
        });
      await audit(
        "auth_sessions_revoked",
        `${revoked} session(s) for provider ${match.providerId ?? "none"}`,
        { success: true },
      );
      return revoked;
    },

    loginRateLimit: {
      isLocked: async (ip, key) => {
        await granted();
        const { loginRateLimiter } =
          await import("../utils/login-rate-limiter.js");
        return loginRateLimiter.isLocked(ip, rateLimitKeyFor(pluginId, key));
      },
      recordFailure: async (ip, key) => {
        await granted();
        const { loginRateLimiter } =
          await import("../utils/login-rate-limiter.js");
        loginRateLimiter.recordFailedAttempt(
          ip,
          rateLimitKeyFor(pluginId, key),
        );
      },
    },

    countLinkedUsers: async (provider) => {
      await granted();
      const { createCurrentUserAuthRepository } =
        await import("../database/repositories/factory.js");
      return createCurrentUserAuthRepository().countUsersForProvider(provider);
    },
    identities: {
      list: async (userId) => {
        await granted();
        const { createCurrentUserAuthRepository } =
          await import("../database/repositories/factory.js");
        const rows =
          await createCurrentUserAuthRepository().listIdentitiesForUser(userId);
        return rows.map((row) => ({
          provider: row.providerId,
          subject: row.subject,
          email: row.email,
        }));
      },
      link: async (userId, identity) => {
        await granted();
        const { createCurrentUserAuthRepository } =
          await import("../database/repositories/factory.js");
        const repository = createCurrentUserAuthRepository();
        const held = await repository.findIdentity(
          identity.provider,
          identity.subject,
        );
        if (held?.userId === userId) return;
        if (held) {
          throw new LoginMethodError(
            "This sign in is linked to another account",
            409,
            "identity_in_use",
          );
        }
        const own = await repository.listIdentitiesForUser(userId);
        if (own.some((row) => row.providerId === identity.provider)) {
          throw new LoginMethodError(
            "This account is already linked to this provider",
            409,
            "provider_linked",
          );
        }
        await repository.linkIdentity({
          userId,
          providerId: identity.provider,
          subject: identity.subject,
          email: identity.email ?? null,
        });
        void audit(
          "auth_identity_linked",
          `${identity.provider} for ${userId}`,
          {
            success: true,
          },
        );
      },
      unlink: async (userId, provider) => {
        await granted();
        const { createCurrentUserAuthRepository, createCurrentUserRepository } =
          await import("../database/repositories/factory.js");
        const repository = createCurrentUserAuthRepository();
        const own = await repository.listIdentitiesForUser(userId);
        const user = await createCurrentUserRepository().findById(userId);
        if (
          !user?.passwordHash &&
          !own.some((row) => row.providerId !== provider)
        ) {
          throw new LoginMethodError(
            "Set a password before unlinking your only sign in",
            409,
            "last_login",
          );
        }
        if ((await repository.unlinkProviderForUser(userId, provider)) > 0) {
          void audit("auth_identity_unlinked", `${provider} for ${userId}`, {
            success: true,
          });
        }
      },
    },
    issueUserToken: (userId, options) =>
      issueUserToken(manifest, userId, options),

    policy: {
      provide: (provider) => {
        if (!declared.includes("auth:policy")) {
          throw capabilityRefused(pluginId, "auth:policy");
        }
        const remove = provideAuthPolicy(pluginId, provider);
        void audit("auth_policy_provide", `${pluginId} sets login rules`, {
          success: true,
        });
        const drop = bag.add(remove, "login policy");
        return () => {
          drop();
          remove();
        };
      },
    },

    listSecondFactors: answeredSync<PluginAuth["listSecondFactors"]>(() =>
      listSecondFactors().map((factor) => ({
        id: factor.id,
        pluginId: factor.pluginId,
      })),
    ),
  };
}
