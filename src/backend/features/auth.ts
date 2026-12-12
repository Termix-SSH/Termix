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
} from "@termix-ssh/plugin-sdk/backend";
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
import { provideAuthPolicy } from "../auth/policy.js";
import {
  ownedRateLimitKey,
  recordFactorEnrollment,
  removeFactorEnrollment,
} from "../auth/factor-enrollment.js";
import { toCoreIdentity, withMethod } from "../plugins/ctx-ssh-auth.js";
import { getActor } from "../plugins/actor.js";
import type { FeatureContext } from "./types.js";

export type FeatureAuth = ReturnType<typeof createFeatureAuth>;

export function createFeatureAuth(ctx: FeatureContext) {
  const id = ctx.id;
  const contributes = ctx.manifest.contributes?.auth ?? {};
  const listed = (list: string[] | undefined, entry: string, field: string) => {
    if (!list?.includes(entry)) {
      throw new Error(
        `Feature ${id} cannot register "${entry}": add it to contributes.auth.${field}`,
      );
    }
  };
  const audit = async (action: string, details: string) => {
    try {
      const { logAudit } = await import("../utils/audit-logger.js");
      await logAudit({
        userId: getActor() ?? null,
        username: `plugin:${id}`,
        action: `plugin_${action}`,
        resourceType: "plugin",
        resourceId: id,
        resourceName: ctx.manifest.name,
        details,
        success: true,
      });
    } catch {
      // Auditing must never break the caller.
    }
  };

  return {
    registerLoginMethod(method: PluginLoginMethod): void {
      listed(contributes.loginMethods, method.id, "loginMethods");
      const named = async (identity: Parameters<typeof toCoreIdentity>[1]) =>
        withMethod(toCoreIdentity(id, identity), method.id);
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

    registerWebAuthnCeremony(ceremony: PluginWebAuthnCeremony): void {
      const dispose = registerWebAuthnCeremony({ ...ceremony, pluginId: id });
      ctx.disposables.add(dispose, `WebAuthn ceremony "${ceremony.id}"`);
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
          await import("../utils/login-rate-limiter.js");
        return loginRateLimiter.isLocked(ip, ownedRateLimitKey(id, key));
      },
      async recordFailure(ip: string, key: string) {
        const { loginRateLimiter } =
          await import("../utils/login-rate-limiter.js");
        loginRateLimiter.recordFailedAttempt(ip, ownedRateLimitKey(id, key));
      },
    },
  };
}
