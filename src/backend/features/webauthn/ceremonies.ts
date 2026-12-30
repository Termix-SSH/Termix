import type {
  AuthenticationResponseJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/server";
import type { PluginWebAuthnCeremony } from "../../plugins/sdk/backend.js";
import type { FeatureAuth } from "../auth.js";
import type { FeatureContext } from "../types.js";
import type { FactorState } from "./factor.js";
import { normalizeUserVerification, type PasskeyService } from "./passkeys.js";
import type { CredentialRepository } from "./repository.js";
import { findUser } from "./users.js";
import { LoginMethodError } from "../../auth/types.js";
import { removeKey } from "./keys.js";
import { getErrorMessage } from "../../utils/error-message.js";

/**
 * The key steps the settings screens run. Termix runs the browser prompt
 * with these options and sends the answer back here. Each answers `{ ok }`
 * or `{ ok: false, error }`.
 */
export function registerCeremonies(
  ctx: Pick<FeatureContext, "db" | "log">,
  auth: Pick<
    FeatureAuth,
    "registerWebAuthnCeremony" | "assertSecondFactorProved"
  >,
  repository: CredentialRepository,
  passkeys: PasskeyService,
  factor: FactorState,
): void {
  const add = (ceremony: PluginWebAuthnCeremony) =>
    auth.registerWebAuthnCeremony(ceremony);

  add({
    id: "register",
    type: "create",
    options: async ({ userId, origin, extra }) => {
      const user = await findUser(ctx, userId);
      if (!user) throw new Error("User not found");
      if (!(await factor.isOn(userId))) {
        await auth.assertSecondFactorProved(userId);
      } else if (!passkeys.mayAddAnotherKey(userId)) {
        throw new LoginMethodError("Tap a key you already have first", 403);
      }
      const { options, challengeId } = await passkeys.registrationOptions({
        userId: user.id,
        username: user.username,
        origin,
        userVerification: normalizeUserVerification(extra.userVerification),
      });
      return {
        publicKey: options as unknown as Record<string, unknown>,
        context: { challengeId },
      };
    },
    finish: async ({ userId, extra, context, response }) => {
      try {
        const result = await passkeys.register({
          userId,
          challengeId: context.challengeId,
          response: response as unknown as RegistrationResponseJSON,
          name: extra.name,
        });
        if (result === "expired") {
          return { ok: false, error: "Registration challenge expired" };
        }
        if (!result) return { ok: false, error: "Passkey registration failed" };
        // The key was just used on this address, so it works here.
        if (extra.askAfterPassword === true) await factor.turnOn(userId);
        return { ok: true };
      } catch (error) {
        if (error instanceof LoginMethodError) {
          return { ok: false, error: error.message };
        }
        ctx.log.warn(
          `Passkey registration failed for ${userId}: ${getErrorMessage(
            error,
          )}`,
        );
        return { ok: false, error: "Passkey registration failed" };
      }
    },
  });

  // Turning the step on needs a tap too: a key only works on the address it
  // was added on, and never over plain http.
  // While the step is on, adding or removing a key or turning the step off
  // needs a fresh tap, so a stolen session can't take it away.
  const proofOptions = async ({ userId }: { userId: string }) => {
    const options = await passkeys.factorOptions(userId);
    if (!options) throw new Error("No security key registered");
    return { publicKey: options as unknown as Record<string, unknown> };
  };
  const proved = (userId: string, response: Record<string, unknown>) =>
    passkeys.verifyFactor(userId, {
      response: response as unknown as AuthenticationResponseJSON,
    });

  add({
    id: "remove-key",
    type: "get",
    options: proofOptions,
    finish: async ({ userId, extra, response }) => {
      if (typeof extra.credentialId !== "string" || !extra.credentialId) {
        return { ok: false, error: "Pick a key to remove" };
      }
      if (!(await proved(userId, response))) {
        return { ok: false, error: "The security key check failed" };
      }
      await removeKey(repository, factor, userId, extra.credentialId);
      return { ok: true };
    },
  });

  add({
    id: "another-key",
    type: "get",
    options: proofOptions,
    finish: async ({ userId, response }) => {
      if (!(await proved(userId, response))) {
        return { ok: false, error: "The security key check failed" };
      }
      passkeys.allowAnotherKey(userId);
      return { ok: true };
    },
  });

  add({
    id: "enable-factor",
    type: "get",
    options: proofOptions,
    finish: async ({ userId, response }) => {
      if (!(await proved(userId, response))) {
        return { ok: false, error: "The security key check failed" };
      }
      try {
        await factor.turnOn(userId);
      } catch (error) {
        if (!(error instanceof LoginMethodError)) throw error;
        return { ok: false, error: error.message };
      }
      return { ok: true };
    },
  });

  add({
    id: "disable-factor",
    type: "get",
    options: proofOptions,
    finish: async ({ userId, response }) => {
      if (!(await proved(userId, response))) {
        return { ok: false, error: "The security key check failed" };
      }
      await factor.turnOff(userId);
      return { ok: true };
    },
  });
}
