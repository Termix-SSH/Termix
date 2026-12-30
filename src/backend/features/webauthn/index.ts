import { LoginMethodError } from "../../auth/types.js";
import type { FeatureContext } from "../types.js";
import { credentials, factors } from "./tables.js";
import {
  createCredentialRepository,
  type CredentialRecord,
} from "./repository.js";
import {
  createPasskeyService,
  normalizeUserVerification,
  requestOrigin,
} from "./passkeys.js";
import { PUBLIC_PATHS, registerPasskeyRoutes } from "./routes.js";
import { SECURITY_KEY_FACTOR, createFactorState } from "./factor.js";
import { passkeysOnSsoPage, passwordlessEnabled } from "./login-options.js";
import { registerCeremonies } from "./ceremonies.js";

export function start(ctx: FeatureContext): void {
  const { auth } = ctx;
  const repository = createCredentialRepository(
    ctx.db,
    ctx.db.define<CredentialRecord>(credentials),
  );
  const passkeys = createPasskeyService(ctx, repository);

  // A passkey method never counts for the password lockout guard, since it
  // only helps a user who already registered one.
  auth.registerLoginMethod({
    id: "passkey",
    labelKey: "signIn",
    icon: "fingerprint",
    kind: "webauthn",
    placement: "inline",
    describe: async () => [
      {
        id: "passkey",
        label: "Passkey",
        enabled: await passwordlessEnabled(ctx),
        ...((await passkeysOnSsoPage(ctx))
          ? {}
          : { views: ["password" as const] }),
      },
    ],
    options: async (request) => {
      if (!(await passwordlessEnabled(ctx))) {
        throw new LoginMethodError("Passkey sign in is turned off", 403);
      }
      const result = await passkeys.authenticationOptions({
        origin: requestOrigin(request.headers),
        userVerification: normalizeUserVerification(
          request.body?.userVerification,
        ),
      });
      return {
        publicKey: result.options as unknown as Record<string, unknown>,
        context: { challengeId: result.challengeId },
      };
    },
    verify: async (request) => {
      if (!(await passwordlessEnabled(ctx))) {
        throw new LoginMethodError("Passkey sign in is turned off", 403);
      }
      return passkeys.verifyLogin(request.body ?? {});
    },
  });

  // A key as the step after a password. Each user turns it on, so a passkey
  // kept only for passwordless sign in never adds a step.
  const factor = createFactorState(auth, ctx.db, ctx.db.define(factors));
  auth.registerSecondFactor({
    id: SECURITY_KEY_FACTOR,
    labelKey: "securityKey.title",
    prompt: { kind: "webauthn" },
    isEnrolled: (userId) => factor.isOn(userId),
    challenge: async (userId) => passkeys.factorOptions(userId),
    verify: (userId, body) => passkeys.verifyFactor(userId, body),
    reset: (userId) => factor.clear(userId),
  });

  registerCeremonies(ctx, auth, repository, passkeys, factor);

  registerPasskeyRoutes(
    ctx.http.router({ public: PUBLIC_PATHS }),
    ctx,
    repository,
    passkeys,
    factor,
  );
}
