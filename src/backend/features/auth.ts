/**
 * Login methods, second factors and passkey ceremonies for built-in
 * features. The same registries plugins fill, with the manifest's lists as
 * the only check.
 */

import type {
  PluginAuthPolicyProvider,
  PluginLoginMethod,
  PluginSecondFactor,
  PluginWebAuthnCeremony,
} from "../plugins/sdk/backend.js";
import { getActorSessionId } from "../plugins/actor.js";
import {
  registerLoginMethod,
  registerSecondFactor,
  registerWebAuthnCeremony,
} from "../auth/registry.js";
import {
  checkLoginFields,
  checkSecondFactorPrompt,
} from "../auth/login-descriptors.js";
import { safeRedirect } from "../auth/logout-redirect.js";
import type { SignInPicture } from "../auth/types.js";
import { provideAuthPolicy } from "../auth/policy.js";
import {
  ownedRateLimitKey,
  recordFactorEnrollment,
  removeFactorEnrollment,
} from "../auth/factor-enrollment.js";
import { toCoreIdentity, withMethod } from "../plugins/ctx-ssh-auth.js";
import { createAuditCall } from "../plugins/audit-calls.js";
import { createExternalAccounts } from "../auth/external-accounts.js";
import {
  registerKeyboardInteractiveInterceptor,
  registerSshAuthProvider,
} from "../hosts/connect/auth-provider-registry.js";
import { ensureCoreSshAuthProviders } from "../hosts/connect/core-providers.js";
import type {
  BrowserSignInRound,
  KeyboardInteractiveDecision,
  KeyboardInteractiveInterceptor,
  SshAuthProvider,
  SshConnectHost,
} from "../hosts/connect/types.js";
import type { PluginManifest } from "../plugins/manifest.js";

/** A decision whose browser round is named after the handler by core. */
export type FeatureKeyboardInteractiveDecision =
  | Exclude<KeyboardInteractiveDecision, BrowserSignInRound>
  | Omit<BrowserSignInRound, "id" | "label">;

/** A keyboard-interactive handler, given its own host settings. */
export interface FeatureKeyboardInteractiveHandler {
  id: string;
  label: string;
  detect: (
    round: Parameters<KeyboardInteractiveInterceptor["detect"]>[0],
    host: SshConnectHost,
    settings: Record<string, unknown>,
  ) =>
    | FeatureKeyboardInteractiveDecision
    | null
    | Promise<FeatureKeyboardInteractiveDecision | null>;
  autoAnswerPasswords?: (
    host: SshConnectHost,
    settings: Record<string, unknown>,
  ) => boolean;
}

/** The part of a feature's context this needs. */
interface FeatureOwner {
  readonly id: string;
  readonly manifest: PluginManifest;
  readonly disposables: {
    add(dispose: () => void | Promise<void>, label?: string): void;
  };
}

export type FeatureAuth = ReturnType<typeof createFeatureAuth>;

export function createFeatureAuth(ctx: FeatureOwner) {
  const id = ctx.id;
  const contributes = ctx.manifest.contributes?.auth ?? {};
  const listed = (list: string[] | undefined, entry: string, field: string) => {
    if (!list?.includes(entry)) {
      throw new Error(
        `Feature ${id} cannot register "${entry}": add it to contributes.auth.${field}`,
      );
    }
  };
  const auditCall = createAuditCall(ctx.manifest);
  const audit = (action: string, details: string) =>
    auditCall(action, details, { success: true });

  return {
    ...createExternalAccounts({ id, audit: auditCall }),

    registerLoginMethod(method: PluginLoginMethod): void {
      listed(contributes.loginMethods, method.id, "loginMethods");
      const named = async (
        identity: Parameters<typeof toCoreIdentity>[1] & SignInPicture,
      ) => {
        const core = toCoreIdentity(id, identity);
        const { picture } = identity;
        return withMethod(
          picture === undefined ? core : { ...core, picture },
          method.id,
        );
      };
      const dispose = registerLoginMethod({
        ...method,
        pluginId: id,
        fields: checkLoginFields(method.fields),
        callback: method.callback
          ? async (...args) => named(await method.callback!(...args))
          : undefined,
        verify: method.verify
          ? async (...args) => named(await method.verify!(...args))
          : undefined,
        logoutRedirect: method.logoutRedirect
          ? async (session) =>
              safeRedirect(await method.logoutRedirect!(session))
          : undefined,
      });
      ctx.disposables.add(dispose, `login method "${method.id}"`);
    },

    registerSecondFactor(factor: PluginSecondFactor): void {
      listed(contributes.secondFactors, factor.id, "secondFactors");
      const dispose = registerSecondFactor({
        ...factor,
        pluginId: id,
        prompt: checkSecondFactorPrompt(factor.prompt),
      });
      ctx.disposables.add(dispose, `second factor "${factor.id}"`);
    },

    /** A login rule; core asks every provider and the strictest wins. */
    providePolicy(provider: PluginAuthPolicyProvider): void {
      const dispose = provideAuthPolicy(id, provider);
      ctx.disposables.add(dispose, "login policy");
    },

    /** An SSH auth type, listed in contributes.auth.sshAuthTypes. */
    registerSshAuthProvider(provider: Omit<SshAuthProvider, "pluginId">): void {
      listed(contributes.sshAuthTypes, provider.type, "sshAuthTypes");
      ensureCoreSshAuthProviders();
      const dispose = registerSshAuthProvider({ ...provider, pluginId: id });
      ctx.disposables.add(dispose, `SSH auth type "${provider.type}"`);
    },

    /**
     * Runs on every keyboard-interactive round of every SSH host, listed in
     * contributes.auth.keyboardInteractive. Settings are this feature's host
     * settings for the host being connected.
     */
    registerKeyboardInteractive(
      handler: FeatureKeyboardInteractiveHandler,
    ): void {
      listed(
        contributes.keyboardInteractive,
        handler.id,
        "keyboardInteractive",
      );
      ensureCoreSshAuthProviders();
      const settingsFor = (host: SshConnectHost) =>
        host.pluginSettings?.[id] ?? {};
      const dispose = registerKeyboardInteractiveInterceptor({
        id: handler.id,
        pluginId: id,
        detect: (round, host) => {
          const found = handler.detect(round, host, settingsFor(host));
          const named = (
            decision: FeatureKeyboardInteractiveDecision | null,
          ): KeyboardInteractiveDecision | null =>
            decision?.kind === "browser"
              ? { ...decision, id: handler.id, label: handler.label }
              : decision;
          return found instanceof Promise ? found.then(named) : named(found);
        },
        autoAnswerPasswords: handler.autoAnswerPasswords
          ? (host) => handler.autoAnswerPasswords!(host, settingsFor(host))
          : undefined,
      });
      ctx.disposables.add(
        dispose,
        `keyboard-interactive handler "${handler.id}"`,
      );
    },

    registerWebAuthnCeremony(ceremony: PluginWebAuthnCeremony): void {
      const dispose = registerWebAuthnCeremony({ ...ceremony, pluginId: id });
      ctx.disposables.add(dispose, `WebAuthn ceremony "${ceremony.id}"`);
    },

    /**
     * Throws STEP_UP_REQUIRED when the caller has a second factor and this
     * session did not prove it lately.
     */
    async assertSecondFactorProved(userId: string): Promise<void> {
      const { assertSecondFactorProved } =
        await import("../auth/fresh-check.js");
      await assertSecondFactorProved(userId, getActorSessionId());
    },

    async recordEnrollment(userId: string, factorId: string): Promise<void> {
      listed(contributes.secondFactors, factorId, "secondFactors");
      await recordFactorEnrollment(id, factorId, userId);
      await audit("auth_factor_enrolled", `${factorId} for ${userId}`);
    },

    async removeEnrollment(userId: string, factorId: string): Promise<void> {
      listed(contributes.secondFactors, factorId, "secondFactors");
      await removeFactorEnrollment(id, factorId, userId);
      await audit("auth_factor_removed", `${factorId} for ${userId}`);
    },

    loginRateLimit: {
      async isLocked(ip: string, key: string) {
        const { loginRateLimiter } =
          await import("../auth/login-rate-limiter.js");
        return loginRateLimiter.isLocked(ip, ownedRateLimitKey(id, key));
      },
      async recordFailure(ip: string, key: string) {
        const { loginRateLimiter } =
          await import("../auth/login-rate-limiter.js");
        loginRateLimiter.recordFailedAttempt(ip, ownedRateLimitKey(id, key));
      },
      /**
       * Counts a try unless it is locked, in one go. Called before a check, so
       * tries sent at the same moment count as well.
       */
      async begin(ip: string, key: string) {
        const { loginRateLimiter } =
          await import("../auth/login-rate-limiter.js");
        const owned = ownedRateLimitKey(id, key);
        const lock = loginRateLimiter.isLocked(ip, owned);
        if (!lock.locked) loginRateLimiter.recordFailedAttempt(ip, owned);
        return lock;
      },
      /** Takes back a try from begin that was not a wrong one. */
      async forgive(ip: string, key: string) {
        const { loginRateLimiter } =
          await import("../auth/login-rate-limiter.js");
        loginRateLimiter.forgiveAttempt(ip, ownedRateLimitKey(id, key));
      },
    },
  };
}
