import type { FeatureContext } from "../types.js";
import { createFeatureAuth } from "../auth.js";
import { enrollments } from "./tables.js";
import { createEnrollmentRepository } from "./repository.js";
import { createTotpService, FACTOR_ID, normalizeCode } from "./totp.js";
import { registerTotpRoutes } from "./routes.js";
import { RULE_KEY, decideRule, readRule } from "./rule.js";
import { isSecondFactorAfterExternalLoginEnabled } from "../../auth/core-auth.js";

export function start(ctx: FeatureContext): void {
  const auth = createFeatureAuth(ctx);
  const totp = createTotpService(
    createEnrollmentRepository(ctx.db, ctx.db.define(enrollments)),
  );

  auth.registerSecondFactor({
    id: FACTOR_ID,
    labelKey: "factor",
    prompt: {
      kind: "code",
      field: "totp_code",
      labelKey: "challenge.enterCode",
    },
    isEnrolled: (userId) => totp.isEnrolled(userId),
    verify: async (userId, body) => {
      const result = await totp.checkCode(
        userId,
        normalizeCode(body.totp_code ?? body.code),
      );
      if (result === null) {
        return {
          ok: false,
          error:
            "Your authenticator could not be read. Contact an admin to reset your second factor.",
        };
      }
      return result;
    },
    reset: (userId) => totp.remove(userId),
  });

  auth.providePolicy({
    evaluate: async (input) =>
      decideRule(
        readRule(await ctx.settings.get(RULE_KEY)),
        input,
        isSecondFactorAfterExternalLoginEnabled(),
      ),
  });

  registerTotpRoutes(ctx.http.router(), ctx, auth, totp);
}
