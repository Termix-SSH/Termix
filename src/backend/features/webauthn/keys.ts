import type { FactorState } from "./factor.js";
import type { CredentialRepository } from "./repository.js";

/**
 * Removes a key. Without one left the security key step could never pass, so
 * it turns off first: a failure in between never leaves it on without a key.
 */
export async function removeKey(
  repository: CredentialRepository,
  factor: FactorState,
  userId: string,
  id: string,
): Promise<void> {
  const keys = await repository.listByUserId(userId);
  if (keys.every((key) => key.id === id) && (await factor.isOn(userId))) {
    await factor.turnOff(userId);
  }
  await repository.deleteForUser(userId, id);
}
