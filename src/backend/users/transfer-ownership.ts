import { and, eq, inArray } from "drizzle-orm";
import {
  credentialAccess,
  folderAccess,
  hostAccess,
  hostProtocolAuth,
  hosts,
  sshCredentials,
  sshFolders,
} from "../database/db/schema.js";
import { createCurrentRepositoryContext } from "../database/repositories/factory.js";
import type { HostUpdate } from "../database/repositories/host-repository.js";
import type { NewCredentialRecord } from "../database/repositories/credential-repository.js";
import { resealProtocolLogin } from "../database/repositories/host-protocol-auth-repository.js";
import { DataCrypto } from "../crypto/data-crypto.js";
import { hostLoginChanged } from "../credentials/login-changed.js";
import { applyDefaultsAfterHostWrites } from "../hosts/defaults/index.js";
import { databaseLogger } from "../logging/logger.js";
import { SharedHostSecretsManager } from "../rbac/shared-host-secrets-manager.js";
import { SharedCredentialSecretsManager } from "../rbac/shared-credential-secrets-manager.js";
import { pruneGrantsBy } from "../rbac/share-access.js";

type Drizzle = ReturnType<typeof createCurrentRepositoryContext>["drizzle"];

/**
 * The folder rules that do not move: the successor already has that folder,
 * and hosts they add to it later must not go to people they never picked.
 */
async function rulesToDrop(
  db: Drizzle,
  fromUserId: string,
  toUserId: string,
): Promise<number[]> {
  const rules = await db
    .select()
    .from(folderAccess)
    .where(inArray(folderAccess.ownerUserId, [fromUserId, toUserId]));
  const placed = await db
    .select({ folder: hosts.folder })
    .from(hosts)
    .where(eq(hosts.userId, toUserId));
  const named = await db
    .select({ folder: sshFolders.name })
    .from(sshFolders)
    .where(eq(sshFolders.userId, toUserId));
  const theirs = [
    ...placed,
    ...named,
    ...rules.filter((rule) => rule.ownerUserId === toUserId),
  ].flatMap(({ folder }) => folder ?? []);
  return rules
    .filter((rule) => rule.ownerUserId === fromUserId)
    .filter(
      (rule) =>
        // Theirs already, so a share to them is moot.
        rule.userId === toUserId ||
        theirs.some(
          (folder) =>
            folder === rule.folder || folder.startsWith(`${rule.folder} / `),
        ),
    )
    .map((rule) => rule.id);
}

/**
 * Hands one user's hosts and credentials to another before the account is
 * deleted, so what they shared keeps working for everyone else: rows are
 * re-encrypted under the successor's key, the grants they issued are now
 * the successor's, and every recipient's snapshot is rebuilt from the new
 * owner's copy.
 */
export async function transferOwnership(
  fromUserId: string,
  toUserId: string,
): Promise<{ hosts: number; credentials: number }> {
  if (fromUserId === toUserId) {
    throw new Error("Cannot transfer ownership to the same user");
  }
  const context = createCurrentRepositoryContext();
  const fromKey = DataCrypto.validateUserAccess(fromUserId);
  const toKey = DataCrypto.validateUserAccess(toUserId);
  const credentialRows = await context.drizzle
    .select()
    .from(sshCredentials)
    .where(eq(sshCredentials.userId, fromUserId));
  const hostRows = await context.drizzle
    .select()
    .from(hosts)
    .where(eq(hosts.userId, fromUserId));

  // Decrypt and re-encrypt everything before opening the write transaction.
  // A corrupt row therefore fails without changing ownership of earlier rows.
  const credentials = credentialRows.map((row) => {
    const plain = DataCrypto.decryptRecord(
      "ssh_credentials",
      row,
      fromUserId,
      fromKey,
    );
    const {
      id: _id,
      userId: _userId,
      ...fields
    } = plain as Record<string, unknown>;
    const encrypted = DataCrypto.encryptRecord(
      "ssh_credentials",
      { ...fields, id: row.id },
      toUserId,
      toKey,
    ) as Record<string, unknown>;
    delete encrypted.id;
    return { id: row.id, update: encrypted as Partial<NewCredentialRecord> };
  });
  const transferredHosts = hostRows.map((row) => {
    const plain = DataCrypto.decryptRecord(
      "ssh_data",
      row,
      fromUserId,
      fromKey,
    );
    const {
      id: _id,
      userId: _userId,
      ...fields
    } = plain as Record<string, unknown>;
    const encrypted = DataCrypto.encryptRecord(
      "ssh_data",
      { ...fields, id: row.id },
      toUserId,
      toKey,
    ) as Record<string, unknown>;
    delete encrypted.id;
    // What they follow was the leaver's. Judged again by the new owner's
    // defaults, every value that differs stays as the host's own.
    encrypted.defaultOverrides = null;
    return { id: row.id, update: encrypted as HostUpdate };
  });
  const credentialIds = credentials.map(({ id }) => id);
  const hostIds = transferredHosts.map(({ id }) => id);
  const loginRows = await context.drizzle
    .select()
    .from(hostProtocolAuth)
    .where(eq(hostProtocolAuth.userId, fromUserId));
  const logins = loginRows.map((row) => ({
    id: row.id,
    update: resealProtocolLogin(row, fromKey, toKey),
  }));
  const droppedRules = await rulesToDrop(context.drizzle, fromUserId, toUserId);

  const apply = (tx: typeof context.drizzle, sync: boolean) => {
    const writes = [
      ...credentials.map(({ id, update }) =>
        tx
          .update(sshCredentials)
          .set({ ...update, userId: toUserId })
          .where(eq(sshCredentials.id, id)),
      ),
      ...transferredHosts.map(({ id, update }) =>
        tx
          .update(hosts)
          .set({ ...update, userId: toUserId })
          .where(eq(hosts.id, id)),
      ),
      ...logins.map(({ id, update }) =>
        tx
          .update(hostProtocolAuth)
          .set({ ...update, userId: toUserId })
          .where(eq(hostProtocolAuth.id, id)),
      ),
      // What was shared with the successor is theirs now.
      tx
        .delete(hostAccess)
        .where(
          and(
            inArray(hostAccess.hostId, hostIds),
            eq(hostAccess.userId, toUserId),
          ),
        ),
      tx
        .delete(credentialAccess)
        .where(
          and(
            inArray(credentialAccess.credentialId, credentialIds),
            eq(credentialAccess.userId, toUserId),
          ),
        ),
      tx
        .update(hostAccess)
        .set({ grantedBy: toUserId })
        .where(eq(hostAccess.grantedBy, fromUserId)),
      tx
        .update(credentialAccess)
        .set({ grantedBy: toUserId })
        .where(eq(credentialAccess.grantedBy, fromUserId)),
      tx.delete(folderAccess).where(inArray(folderAccess.id, droppedRules)),
      tx
        .update(folderAccess)
        .set({ ownerUserId: toUserId })
        .where(eq(folderAccess.ownerUserId, fromUserId)),
      tx
        .update(folderAccess)
        .set({ grantedBy: toUserId })
        .where(eq(folderAccess.grantedBy, fromUserId)),
    ];
    if (sync) {
      for (const write of writes) write.run();
      return undefined;
    }
    return Promise.all(writes);
  };

  if (context.dialect === "sqlite") {
    context.drizzle.transaction((tx) => apply(tx, true));
  } else {
    await context.drizzle.transaction((tx) => apply(tx, false));
  }

  // Shares the leaver made on hosts of other people only stay when the
  // successor may share those hosts too.
  await pruneGrantsBy([toUserId]);
  await applyDefaultsAfterHostWrites(hostIds);

  const hostSecrets = SharedHostSecretsManager.getInstance();
  for (const hostId of hostIds) {
    try {
      await hostSecrets.resyncHost(hostId);
    } catch (error) {
      databaseLogger.warn("Failed to resync host shares after transfer", {
        operation: "transfer_ownership_host_resync",
        hostId,
        error,
      });
    }
  }
  const credentialSecrets = SharedCredentialSecretsManager.getInstance();
  for (const credentialId of credentialIds) {
    try {
      await credentialSecrets.resyncCredential(credentialId, toUserId);
    } catch (error) {
      databaseLogger.warn("Failed to resync credential shares after transfer", {
        operation: "transfer_ownership_credential_resync",
        credentialId,
        error,
      });
    }
  }

  for (const hostId of hostIds) hostLoginChanged(hostId, toUserId);

  databaseLogger.info("Ownership transferred", {
    operation: "transfer_ownership",
    fromUserId,
    toUserId,
    hosts: hostIds.length,
    credentials: credentialIds.length,
  });
  return { hosts: hostIds.length, credentials: credentialIds.length };
}
