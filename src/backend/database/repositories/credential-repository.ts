import {
  assertSecretsAllowed,
  changedFields,
  credentialStorageAllowed,
} from "../../hosts/credential-storage.js";
import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { randomUUID } from "crypto";
import { sshCredentials, sshCredentialUsage } from "../db/schema.js";
import type { DatabaseContext } from "./database-context.js";
import { DataCrypto, splitSecrets } from "../../crypto/data-crypto.js";
import { rowsAffected } from "./mutation-result.js";
import {
  deleteReturning,
  insertReturning,
  updateReturning,
} from "./returning.js";

export type CredentialRecord = typeof sshCredentials.$inferSelect;
export type NewCredentialRecord = typeof sshCredentials.$inferInsert;
type CredentialUpdate = Partial<Omit<NewCredentialRecord, "id" | "userId">>;

/** Stamps a new password or key, and lets the next reminder go out. */
export function ageUpdate(
  current: Record<string, unknown> | null,
  update: Record<string, unknown>,
): { secretChangedAt?: string; secretReminderSentAt?: null } {
  if (!current) return {};
  const differs = (field: string) =>
    field in update && (update[field] || null) !== (current[field] || null);
  if (differs("password") || differs("key")) {
    return {
      secretChangedAt: new Date().toISOString(),
      secretReminderSentAt: null,
    };
  }
  return differs("secretReminder") ? { secretReminderSentAt: null } : {};
}

export class CredentialRepository {
  constructor(
    private readonly context: DatabaseContext,
    private readonly onWrite?: () => void | Promise<void>,
  ) {}

  async create(credential: NewCredentialRecord): Promise<CredentialRecord> {
    const rows = await insertReturning(this.context, sshCredentials, {
      syncId: randomUUID(),
      ...credential,
    });
    await this.afterWrite();
    return rows[0];
  }

  async createEncryptedForUser(
    userId: string,
    credential: NewCredentialRecord | Record<string, unknown>,
  ): Promise<CredentialRecord> {
    assertSecretsAllowed("ssh_credentials", credential);
    const userDataKey = DataCrypto.validateUserAccess(userId);
    const record = {
      syncId: randomUUID(),
      ...credential,
    } as Record<string, unknown>;
    // A caller that does not know, like an import, passes null.
    if (
      record.secretChangedAt === undefined &&
      (record.password || record.key)
    ) {
      record.secretChangedAt = new Date().toISOString();
    }
    let rows: CredentialRecord[];
    if (record.id) {
      rows = await insertReturning(
        this.context,
        sshCredentials,
        this.encryptCredentialRecordForWrite(
          record,
          userId,
          userDataKey,
        ) as NewCredentialRecord,
      );
    } else {
      // Secrets are sealed with the row id, so they go in once it has one.
      const { plain, secrets } = splitSecrets("ssh_credentials", record);
      const [inserted] = await insertReturning(
        this.context,
        sshCredentials,
        plain as NewCredentialRecord,
      );
      rows = [inserted];
      if (Object.keys(secrets).length) {
        try {
          const sealed = this.encryptCredentialRecordForWrite(
            { ...secrets, id: inserted.id },
            userId,
            userDataKey,
          ) as Record<string, unknown>;
          delete sealed.id;
          const updated = await updateReturning(
            this.context,
            sshCredentials,
            sealed as CredentialUpdate,
            eq(sshCredentials.id, inserted.id),
          );
          rows = [updated[0] ?? inserted];
        } catch (error) {
          await this.context.drizzle
            .delete(sshCredentials)
            .where(eq(sshCredentials.id, inserted.id));
          throw error;
        }
      }
    }

    await this.afterWrite();
    return DataCrypto.decryptRecord(
      "ssh_credentials",
      rows[0],
      userId,
      userDataKey,
    );
  }

  async listByIds(ids: number[]): Promise<CredentialRecord[]> {
    if (ids.length === 0) return [];
    return this.context.drizzle
      .select()
      .from(sshCredentials)
      .where(inArray(sshCredentials.id, ids));
  }

  async findByIdForUser(
    userId: string,
    credentialId: number,
  ): Promise<CredentialRecord | null> {
    const rows = await this.context.drizzle
      .select()
      .from(sshCredentials)
      .where(
        and(
          eq(sshCredentials.id, credentialId),
          eq(sshCredentials.userId, userId),
        ),
      )
      .limit(1);

    return rows[0] ?? null;
  }

  async findById(credentialId: number): Promise<CredentialRecord | null> {
    const rows = await this.context.drizzle
      .select()
      .from(sshCredentials)
      .where(eq(sshCredentials.id, credentialId))
      .limit(1);

    return rows[0] ?? null;
  }

  async listByUserId(userId: string): Promise<CredentialRecord[]> {
    return this.context.drizzle
      .select()
      .from(sshCredentials)
      .where(eq(sshCredentials.userId, userId))
      .orderBy(desc(sshCredentials.updatedAt));
  }

  /** Own credentials with a reminder, for the job that sends them. */
  async listWithReminders(): Promise<CredentialRecord[]> {
    return this.context.drizzle
      .select()
      .from(sshCredentials)
      .where(
        and(
          isNotNull(sshCredentials.secretReminder),
          isNull(sshCredentials.sharedSource),
        ),
      );
  }

  /** Not an edit, so the row's updatedAt stays. */
  async markReminderSent(credentialId: number, sentAt: string): Promise<void> {
    await this.context.drizzle
      .update(sshCredentials)
      .set({ secretReminderSentAt: sentAt })
      .where(eq(sshCredentials.id, credentialId));
    await this.afterWrite();
  }

  async findIdForImportIdentity(
    userId: string,
    name: string,
    username: string | null,
  ): Promise<number | null> {
    const rows = await this.context.drizzle
      .select({ id: sshCredentials.id })
      .from(sshCredentials)
      .where(
        and(
          eq(sshCredentials.userId, userId),
          eq(sshCredentials.name, name),
          eq(sshCredentials.username, username),
        ),
      )
      .limit(1);

    return rows[0]?.id ?? null;
  }

  async findDecryptedByIdForUser(
    userId: string,
    credentialId: number,
  ): Promise<CredentialRecord | null> {
    const row = await this.findByIdForUser(userId, credentialId);
    return this.decryptOne(row, userId);
  }

  async listDecryptedByUserId(userId: string): Promise<CredentialRecord[]> {
    const rows = await this.listByUserId(userId);
    return this.decryptMany(rows, userId);
  }

  async listFolders(userId: string): Promise<string[]> {
    const rows = await this.context.drizzle
      .select({ folder: sshCredentials.folder })
      .from(sshCredentials)
      .where(eq(sshCredentials.userId, userId));

    return [...new Set(rows.map((row) => row.folder).filter(Boolean))].sort();
  }

  async renameFolder(
    userId: string,
    oldName: string,
    newName: string,
  ): Promise<number> {
    const result = await this.context.drizzle
      .update(sshCredentials)
      .set({ folder: newName, updatedAt: sql`CURRENT_TIMESTAMP` })
      .where(
        and(
          eq(sshCredentials.userId, userId),
          eq(sshCredentials.folder, oldName),
        ),
      );

    if (rowsAffected(result) > 0) {
      await this.afterWrite();
    }

    return rowsAffected(result);
  }

  async updateForUser(
    userId: string,
    credentialId: number,
    update: CredentialUpdate,
  ): Promise<CredentialRecord | null> {
    const rows = await updateReturning(
      this.context,
      sshCredentials,
      { ...update, updatedAt: sql`CURRENT_TIMESTAMP` },
      and(
        eq(sshCredentials.id, credentialId),
        eq(sshCredentials.userId, userId),
      ),
    );

    await this.afterWrite();
    return rows[0] ?? null;
  }

  async updateEncryptedForUser(
    userId: string,
    credentialId: number,
    update: CredentialUpdate,
  ): Promise<CredentialRecord | null> {
    const touchesAge = ["password", "key", "secretReminder"].some(
      (field) => field in update,
    );
    const current =
      !credentialStorageAllowed() || touchesAge
        ? await this.findDecryptedByIdForUser(userId, credentialId)
        : null;
    if (!credentialStorageAllowed()) {
      assertSecretsAllowed("ssh_credentials", changedFields(update, current));
    }
    const userDataKey = DataCrypto.validateUserAccess(userId);
    const encryptedUpdate = this.encryptCredentialRecordForWrite(
      { ...update, ...ageUpdate(current, update), id: credentialId },
      userId,
      userDataKey,
    ) as Record<string, unknown>;
    delete encryptedUpdate.id;

    const rows = await updateReturning(
      this.context,
      sshCredentials,
      { ...encryptedUpdate, updatedAt: sql`CURRENT_TIMESTAMP` },
      and(
        eq(sshCredentials.id, credentialId),
        eq(sshCredentials.userId, userId),
      ),
    );

    await this.afterWrite();
    return this.decryptOne(rows[0] ?? null, userId);
  }

  /**
   * Manual drag-to-reorder write path. Updates sortOrder for each id one row
   * at a time inside a transaction rather than a single set-for-all-matching
   * -ids statement, matching HostRepository.reorderForUser.
   */
  async reorderForUser(
    userId: string,
    positions: { id: number; sortOrder: number }[],
  ): Promise<number> {
    if (positions.length === 0) return 0;

    let affected: number;
    if (this.context.dialect === "sqlite") {
      affected = this.context.drizzle.transaction((tx) => {
        let count = 0;
        for (const { id, sortOrder } of positions) {
          const result = tx
            .update(sshCredentials)
            .set({ sortOrder, updatedAt: sql`CURRENT_TIMESTAMP` })
            .where(
              and(eq(sshCredentials.id, id), eq(sshCredentials.userId, userId)),
            )
            .run();
          count += rowsAffected(result);
        }
        return count;
      });
    } else {
      affected = await this.context.drizzle.transaction(async (tx) => {
        let count = 0;
        for (const { id, sortOrder } of positions) {
          const result = await tx
            .update(sshCredentials)
            .set({ sortOrder, updatedAt: sql`CURRENT_TIMESTAMP` })
            .where(
              and(eq(sshCredentials.id, id), eq(sshCredentials.userId, userId)),
            );
          count += rowsAffected(result);
        }
        return count;
      });
    }

    if (affected > 0) {
      await this.afterWrite();
    }

    return affected;
  }

  async deleteForUser(
    userId: string,
    credentialId: number,
  ): Promise<{ syncId: string | null } | null> {
    const rows = await deleteReturning(
      this.context,
      sshCredentials,
      and(
        eq(sshCredentials.id, credentialId),
        eq(sshCredentials.userId, userId),
      ),
    );

    await this.afterWrite();
    return rows[0] ? { syncId: rows[0].syncId } : null;
  }

  async deleteByUserId(userId: string): Promise<number> {
    const result = await this.context.drizzle
      .delete(sshCredentials)
      .where(eq(sshCredentials.userId, userId));

    if (rowsAffected(result) > 0) {
      await this.afterWrite();
    }

    return rowsAffected(result);
  }

  async recordUsage(
    userId: string,
    credentialId: number,
    hostId: number,
    usedAt = new Date().toISOString(),
  ): Promise<void> {
    await this.context.drizzle.insert(sshCredentialUsage).values({
      credentialId,
      hostId,
      userId,
      usedAt,
    });

    await this.context.drizzle
      .update(sshCredentials)
      .set({
        lastUsed: usedAt,
        usageCount: sql`${sshCredentials.usageCount} + 1`,
      })
      .where(
        and(
          eq(sshCredentials.id, credentialId),
          eq(sshCredentials.userId, userId),
        ),
      );
    await this.afterWrite();
  }

  private decryptOne<T extends Record<string, unknown>>(
    record: T | null,
    userId: string,
  ): T | null {
    if (!record) return null;
    const userDataKey = DataCrypto.getUserDataKey(userId);
    if (!userDataKey) return null;
    return DataCrypto.decryptRecord(
      "ssh_credentials",
      record,
      userId,
      userDataKey,
    );
  }

  private decryptMany<T extends Record<string, unknown>>(
    records: T[],
    userId: string,
  ): T[] {
    const userDataKey = DataCrypto.getUserDataKey(userId);
    if (!userDataKey) return [];
    return DataCrypto.decryptRecords(
      "ssh_credentials",
      records,
      userId,
      userDataKey,
    );
  }

  /**
   * Re-keys every credential of one user to another: decrypt under the old
   * owner's key, encrypt under the new one, change the owner. Used when an
   * account is deleted and its data is inherited rather than dropped.
   */
  async transferAllToUser(
    fromUserId: string,
    toUserId: string,
  ): Promise<number[]> {
    const fromKey = DataCrypto.validateUserAccess(fromUserId);
    const toKey = DataCrypto.validateUserAccess(toUserId);
    const rows = await this.context.drizzle
      .select()
      .from(sshCredentials)
      .where(eq(sshCredentials.userId, fromUserId));
    const moved: number[] = [];
    for (const row of rows) {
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
      await this.context.drizzle
        .update(sshCredentials)
        .set({
          ...(encrypted as Partial<NewCredentialRecord>),
          userId: toUserId,
        })
        .where(eq(sshCredentials.id, row.id));
      moved.push(row.id);
    }
    if (moved.length) await this.afterWrite();
    return moved;
  }

  private encryptCredentialRecordForWrite<T extends Record<string, unknown>>(
    record: T,
    userId: string,
    userDataKey: Buffer,
  ): T {
    return DataCrypto.encryptRecord(
      "ssh_credentials",
      record,
      userId,
      userDataKey,
    );
  }

  private async afterWrite(): Promise<void> {
    await this.onWrite?.();
  }
}
