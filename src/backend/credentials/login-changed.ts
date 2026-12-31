/** Tells whoever holds a host's login, like a running stats poll, to read it again. */
import { createCurrentCredentialChangeRepository } from "../database/repositories/factory.js";
import { pluginEvents, TOPICS } from "../plugins/events.js";

export function hostLoginChanged(hostId: number, userId: string): void {
  pluginEvents.emit(TOPICS.hostUpdated, { hostId, userId });
}

export async function credentialLoginChanged(
  credentialId: number,
): Promise<void> {
  const uses =
    await createCurrentCredentialChangeRepository().listHostsUsing(
      credentialId,
    );
  for (const { hostId, userId } of uses) hostLoginChanged(hostId, userId);
}
