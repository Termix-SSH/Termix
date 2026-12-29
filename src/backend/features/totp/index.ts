import type { FeatureContext } from "../types.js";
import { enrollments } from "./tables.js";
import {
  createEnrollmentRepository,
  type EnrollmentRecord,
} from "./repository.js";
import { createTotpService, FACTOR_ID, normalizeCode } from "./totp.js";
import { registerTotpRoutes } from "./routes.js";

export function start(ctx: FeatureContext): void {
  const { auth } = ctx;
  const totp = createTotpService(
    createEnrollmentRepository(
      ctx.db,
      ctx.db.define<EnrollmentRecord>(enrollments),
    ),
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

  registerTotpRoutes(ctx.http.router(), ctx, auth, totp);
}
