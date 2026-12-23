import {
  createCurrentCredentialRepository,
  createCurrentHostRepository,
  createCurrentHostResolutionRepository,
  createCurrentRepositoryContext,
} from "../database/repositories/factory.js";
import { selectRows, type RawRow } from "../trash/raw-rows.js";
import { HOSTS } from "../trash/snapshot.js";
import { moveToTrash, type DeleteOptions } from "../trash/trash.js";

/** What a host loses with its credential, as it was stored. */
const LOGIN_COLUMNS = [
  "auth_type",
  "credential_id",
  "password",
  "key",
  "key_password",
];

/**
 * Deletes a credential the user owns, into the trash unless the options say
 * otherwise: hosts using it fall back to password
 * auth with no secret, and shares are re-snapshotted. Shared by the delete
 * route and sync. Null when it does not exist or is not the user's.
 */
export async function deleteOwnedCredential(
  userId: string,
  credentialId: number,
  options: DeleteOptions = {},
): Promise<{ name: string | null; trashId: number | null } | null> {
  const credential =
    await createCurrentCredentialRepository().findDecryptedByIdForUser(
      userId,
      credentialId,
    );
  if (!credential) return null;

  const hostsUsingCredential =
    await createCurrentHostResolutionRepository().listHostsUsingCredentialForUser(
      userId,
      credentialId,
    );

  const hostIds = hostsUsingCredential.map((host) => host.id);
  const stored = await selectRows(
    createCurrentRepositoryContext(),
    HOSTS,
    "id",
    hostIds,
  );
  const { items, undo } = await moveToTrash(
    userId,
    "credential",
    [credentialId],
    {
      ...options,
      amend: (_id, payload) => {
        payload.logins = stored.map((row) => ({
          hostId: Number(row.id),
          columns: Object.fromEntries(
            LOGIN_COLUMNS.map((column) => [column, row[column] ?? null]),
          ) as RawRow,
        }));
        payload.links = payload.links.filter(
          (link) =>
            link.table !== HOSTS ||
            !hostIds.includes(Number(link.id)) ||
            link.column !== "credential_id",
        );
      },
    },
  );

  try {
    await removeCredential(userId, credentialId, hostIds);
  } catch (error) {
    await undo();
    throw error;
  }
  return {
    name: (credential.name as string | null) ?? null,
    trashId: items.get(credentialId) ?? null,
  };
}

async function removeCredential(
  userId: string,
  credentialId: number,
  hostIds: number[],
): Promise<void> {
  if (hostIds.length > 0) {
    await createCurrentHostRepository().updateManyForUser(userId, hostIds, {
      credentialId: null,
      password: null,
      key: null,
      keyPassword: null,
      authType: "password",
    });
  }

  const { SharedHostSecretsManager } =
    await import("../rbac/shared-host-secrets-manager.js");
  const sharedSecretsManager = SharedHostSecretsManager.getInstance();
  await sharedSecretsManager.deleteForCredential(credentialId);

  await createCurrentCredentialRepository().deleteForUser(userId, credentialId);

  // Shares stay in place; re-snapshot so recipients fall back to whatever
  // auth the host still has (or lose the stale credential copy).
  for (const hostId of hostIds) {
    await sharedSecretsManager.resyncHost(hostId);
  }
}
