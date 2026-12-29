/**
 * Accounts that sign in through something outside Termix: finishing a redirect
 * login, linking identities, and ending the sessions such a login made. Shared
 * by the built-in login features and ctx.auth.
 */

import { LoginMethodError, type PluginAuth } from "../plugins/sdk/backend.js";
import type { AuditCall } from "../plugins/audit-calls.js";
import { getLoginMethod } from "./registry.js";

export type ExternalAccounts = Pick<
  PluginAuth,
  "completeRedirectLogin" | "revokeSessions" | "countLinkedUsers" | "identities"
>;

export function createExternalAccounts({
  id,
  audit,
}: {
  id: string;
  audit: AuditCall;
}): ExternalAccounts {
  return {
    completeRedirectLogin: async (methodId, req, res) => {
      const method = getLoginMethod(methodId);
      if (!method || method.pluginId !== id) {
        throw new Error(`${id} has no registered login method "${methodId}"`);
      }
      const { handleRedirectCallback } = await import("./redirect-login.js");
      await handleRedirectCallback(method, req as never, res as never);
    },

    revokeSessions: async (match) => {
      if (!match.sub && !match.sid) return 0;
      const { AuthManager } = await import("./auth-manager.js");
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

    countLinkedUsers: async (provider) => {
      const { createCurrentUserAuthRepository } =
        await import("../database/repositories/factory.js");
      return createCurrentUserAuthRepository().countUsersForProvider(provider);
    },
    identities: {
      list: async (userId) => {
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
          const { removeProfilePicture } = await import("./profile-picture.js");
          await removeProfilePicture(userId, provider);
          void audit("auth_identity_unlinked", `${provider} for ${userId}`, {
            success: true,
          });
        }
      },
    },
  };
}
