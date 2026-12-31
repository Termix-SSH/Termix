/**
 * Turning a second factor on or off for a user. Shared by plugins (through
 * ctx.auth, after its checks) and by features built into core.
 */

import { getActor, getActorSessionId } from "../plugins/actor.js";

export async function recordFactorEnrollment(
  ownerId: string,
  factorId: string,
  userId: string,
): Promise<void> {
  const { assertSecondFactorEnrollmentAllowed } =
    await import("./core-auth.js");
  assertSecondFactorEnrollmentAllowed();
  const {
    createCurrentSessionRepository,
    createCurrentTrustedDeviceRepository,
    createCurrentUserAuthRepository,
  } = await import("../database/repositories/factory.js");
  await createCurrentUserAuthRepository().recordSecondFactor(
    userId,
    ownerId,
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
}

export async function removeFactorEnrollment(
  ownerId: string,
  factorId: string,
  userId: string,
): Promise<void> {
  const { createCurrentUserAuthRepository } =
    await import("../database/repositories/factory.js");
  await createCurrentUserAuthRepository().removeSecondFactor(
    userId,
    ownerId,
    factorId,
  );
}

/** Keeps a plugin's or feature's lockout keys apart from core's. */
export function ownedRateLimitKey(ownerId: string, key: string): string {
  return `plugin:${ownerId}:${key}`;
}
