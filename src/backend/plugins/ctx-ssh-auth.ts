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
  PluginSshHost,
} from "@termix-ssh/plugin-sdk/backend";
import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";
import { LoginMethodError } from "@termix-ssh/plugin-sdk/backend";
import {
  assertCapability,
  capabilityRefused,
  hasCachedCapability,
  hasCapability,
  warmPluginGrants,
} from "./permissions.js";
import { randomBytes } from "node:crypto";
import { getActor } from "./actor.js";
import {
  ownedRateLimitKey,
  recordFactorEnrollment,
  removeFactorEnrollment,
} from "../auth/factor-enrollment.js";
import type { DisposableBag } from "./disposables.js";
import { redactHostSecrets } from "./ctx-hosts.js";
import { issueUserToken } from "./ctx-users.js";
import { probeHost } from "./ctx-probe.js";
import type { AuditCall } from "./audit-calls.js";
import {
  createHostConnections,
  poolKeyFor,
  sshAuthTypes,
  type HostTarget,
} from "../hosts/connect/connections.js";
import {
  registerKeyboardInteractiveInterceptor,
  registerSshAuthProvider,
} from "../hosts/connect/auth-provider-registry.js";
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
} from "../hosts/connect/types.js";

/** Set by core's plugin process bridge on hooks that answer with Promises. */
function isRemote(hooks: object): boolean {
  return (hooks as { remote?: unknown }).remote === true;
}

interface Deps {
  manifest: PluginManifest;
  bag: DisposableBag;
  audit: AuditCall;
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
const HOST_REF_FIELD = "hostRef";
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
function withTypedSecrets(
  resolved: SshConnectHost,
  copy: Record<string, unknown>,
): SshConnectHost {
  if (copy === resolved) return resolved;
  const set = OVERRIDE_FIELDS.filter(
    (field) => typeof copy[field] === "string" && copy[field] !== "",
  );
  if (set.length === 0) return resolved;
  const merged: SshConnectHost = { ...resolved };
  for (const field of set) merged[field] = copy[field] as string;
  if (typeof copy.authType === "string") merged.authType = copy.authType;
  return merged;
}

export function createPluginSsh({ manifest, bag, audit }: Deps): PluginSsh {
  const pluginId = manifest.id;
  const declared = manifest.capabilities;
  const connections = createHostConnections({ owner: pluginId, bag, audit });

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
  const targetOf = (host: number | PluginSshHost): HostTarget => {
    const userId = userFor(host);
    if (typeof host === "number") return { host, userId };
    const known = lookup(host);
    return known
      ? {
          host: withTypedSecrets(known.host, host),
          userId,
          savedId: known.host.id,
        }
      : { host: { ...(host as unknown as SshConnectHost), userId }, userId };
  };

  /** The check and the target for one new connection, refusals audited. */
  const allowedTarget = async (
    host: number | PluginSshHost,
  ): Promise<HostTarget> => {
    try {
      await checkSsh(true);
      return targetOf(host);
    } catch (error) {
      await audit("ssh_connect", describeHost(host), {
        success: false,
        errorMessage: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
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
      const target = await allowedTarget(host);
      const connection = await connections.connect(target, options);
      return {
        client: connection.client as never,
        jumpClient: connection.jumpClient as never,
        host: handOut(connection.host, target.userId),
        dispose: connection.dispose,
      };
    },

    exec: async (host, command, execOptions) =>
      connections.exec(await allowedTarget(host), command, execOptions),

    withConnection: async (host, options, fn) => {
      await checkSsh(true);
      return connections.withConnection(targetOf(host), options, (client) =>
        fn(client as never),
      );
    },

    jumpChain: async (jumpHosts, chainOptions) => {
      await checkSsh(true);
      const { client, dispose } = await connections.jumpChain(
        jumpHosts,
        userFor(chainOptions?.forHost),
        chainOptions?.prompt,
      );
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

    poolKey: ((pool: string, host: PluginSshHost) => {
      let actor = "";
      try {
        actor = userFor(host);
      } catch {
        // no acting user, the key still names the plugin and host
      }
      return poolKeyFor(pluginId, pool, host as SshConnectHost, actor);
    }) as unknown as PluginSsh["poolKey"],

    dropPooled: connections.dropPooled,

    resolveHost: async (hostId, options) => {
      await checkSsh(true);
      const userId = actingUser();
      // allowMissingLogin is not in the SDK types yet; plugins cast it.
      const resolved = await connections.resolveHost(hostId, userId, options);
      if (!resolved) return null;
      // The secrets only go to a plugin that declared it reads them.
      if (await hasCapability(pluginId, "credentials:read", declared)) {
        await audit("credentials_read", describeHost(hostId), {
          success: true,
        });
        remember(resolved, resolved, userId);
        return resolved as unknown as PluginSshHost;
      }
      return handOut(resolved, userId);
    },

    // The config it returns carries the password and private key, so it
    // needs credentials:read on top of the connect pair.
    prepare: async (host, options) => {
      await checkSsh(true);
      await assertCapability(pluginId, "credentials:read", declared);
      return connections.prepare(targetOf(host), options) as never;
    },

    openTransport: async (host, config, transportOptions) => {
      await checkSsh(true);
      return connections.openTransport(
        targetOf(host),
        config as MutableConnectConfig,
        transportOptions,
      );
    },

    startInteraction: async (interaction, request) => {
      await checkSsh(true);
      return connections.startInteraction(interaction, request, actingUser());
    },

    cancelInteraction: async (interaction, request) => {
      await checkSsh(false);
      return connections.cancelInteraction(interaction, request, actingUser());
    },

    classifyKeyboardInteractive:
      sshAuthTypes.classifyKeyboardInteractive as unknown as PluginSsh["classifyKeyboardInteractive"],
    autoResponses: sshAuthTypes.autoResponses,
    requiresSecret:
      sshAuthTypes.requiresSecret as unknown as PluginSsh["requiresSecret"],
    supportsBackground:
      sshAuthTypes.supportsBackground as unknown as PluginSsh["supportsBackground"],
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

const rateLimitKeyFor = ownedRateLimitKey;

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
      await recordFactorEnrollment(pluginId, factorId, userId);
      await audit("auth_factor_enrolled", `${factorId} for ${userId}`, {
        success: true,
      });
    },

    removeEnrollment: async (userId, factorId) => {
      requireDeclared(contributes.secondFactors, factorId, "secondFactors");
      await granted();
      await removeFactorEnrollment(pluginId, factorId, userId);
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

    listSecondFactors: (() =>
      listSecondFactors().map((factor) => ({
        id: factor.id,
        pluginId: factor.pluginId,
      }))) as unknown as PluginAuth["listSecondFactors"],
  };
}
