import { createCurrentHostProtocolAuthRepository } from "../../database/repositories/factory.js";
import {
  decryptProtocolLogin,
  type HostProtocolLogin,
} from "../../database/repositories/host-protocol-auth-repository.js";
import { DataCrypto } from "../../crypto/data-crypto.js";

/** The key a host's logins are sealed with. Throws while it is locked. */
export function ownerKey(ownerId: string): Buffer {
  const dek = DataCrypto.getUserDataKey(ownerId);
  if (!dek) throw new Error(`The data key of ${ownerId} is locked`);
  return dek;
}

/** Every login of a host, decrypted with its owner's key. */
export async function listProtocolLogins(
  hostId: number,
  ownerId: string,
): Promise<HostProtocolLogin[]> {
  const dek = ownerKey(ownerId);
  return createCurrentHostProtocolAuthRepository().listForHost(hostId, dek);
}

/** listProtocolLogins for many hosts of one owner, in one query. */
export async function listProtocolLoginsForHosts(
  hostIds: number[],
  ownerId: string,
): Promise<Map<number, HostProtocolLogin[]>> {
  const dek = ownerKey(ownerId);
  const result = new Map<number, HostProtocolLogin[]>();
  for (const row of await createCurrentHostProtocolAuthRepository().listRowsForHosts(
    hostIds,
  )) {
    const logins = result.get(row.hostId) ?? [];
    logins.push(decryptProtocolLogin(row, dek));
    result.set(row.hostId, logins);
  }
  return result;
}
