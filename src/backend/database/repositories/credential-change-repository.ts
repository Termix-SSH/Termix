import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  ne,
  or,
} from "drizzle-orm";
import {
  credentialChangeHosts,
  credentialChanges,
  hostProtocolAuth,
  hosts,
  sshCredentials,
} from "../db/schema.js";
import type { DatabaseContext } from "./database-context.js";
import { DataCrypto } from "../../crypto/data-crypto.js";
import type { Login } from "../../credentials/change/types.js";

export type ChangeRecord = typeof credentialChanges.$inferSelect;
export type ChangeHostRecord = typeof credentialChangeHosts.$inferSelect;
type NewChange = Omit<
  typeof credentialChanges.$inferInsert,
  "oldSecret" | "newSecret"
>;

const TABLE = "credential_changes";

/** Nobody knows yet which login a host in one of these states has. */
export const UNSETTLED = ["changing", "removing", "unsure"];

/**
 * Changes of a password or key on many hosts. Every write is on disk when it
 * returns, because a host is only touched after its state was written.
 */
export class CredentialChangeRepository {
  constructor(private readonly context: DatabaseContext) {}

  async create(
    change: NewChange,
    logins: { old: Login; next: Login },
    rows: Array<{ hostId: number; name: string }>,
  ): Promise<ChangeRecord> {
    const sealed = DataCrypto.encryptRecordForUser(
      TABLE,
      {
        id: change.id,
        oldSecret: JSON.stringify(logins.old),
        newSecret: JSON.stringify(logins.next),
      },
      change.userId,
    );
    const head = {
      ...change,
      oldSecret: sealed.oldSecret,
      newSecret: sealed.newSecret,
    };
    const hostRows = rows.map((row, position) => ({
      ...row,
      changeId: change.id,
      position,
      updatedAt: change.startedAt,
    }));
    // Together, so a server that dies here never leaves a change with no hosts.
    if (this.context.dialect === "sqlite") {
      this.context.drizzle.transaction((tx) => {
        tx.insert(credentialChanges).values(head).run();
        tx.insert(credentialChangeHosts).values(hostRows).run();
      });
    } else {
      await this.context.drizzle.transaction(async (tx) => {
        await tx.insert(credentialChanges).values(head);
        await tx.insert(credentialChangeHosts).values(hostRows);
      });
    }
    return (await this.find(change.id))!;
  }

  async find(id: string): Promise<ChangeRecord | null> {
    const [row] = await this.context.drizzle
      .select()
      .from(credentialChanges)
      .where(eq(credentialChanges.id, id))
      .limit(1);
    return row ?? null;
  }

  async listForUser(userId: string): Promise<ChangeRecord[]> {
    return this.context.drizzle
      .select()
      .from(credentialChanges)
      .where(eq(credentialChanges.userId, userId))
      .orderBy(desc(credentialChanges.startedAt));
  }

  /** Changes of every user that did not run to their end. */
  async listOpen(): Promise<ChangeRecord[]> {
    return this.context.drizzle
      .select()
      .from(credentialChanges)
      .where(ne(credentialChanges.status, "ended"));
  }

  /** Changes with a host that was cut off or gave no clear answer. */
  async listUnsettled(): Promise<ChangeRecord[]> {
    const rows = await this.context.drizzle
      .selectDistinct({ id: credentialChangeHosts.changeId })
      .from(credentialChangeHosts)
      .where(inArray(credentialChangeHosts.state, UNSETTLED));
    const swapping = and(
      eq(credentialChanges.phase, "swapped"),
      isNotNull(credentialChanges.newCredentialId),
    );
    const ids = rows.map((row) => row.id);
    return this.context.drizzle
      .select()
      .from(credentialChanges)
      .where(
        ids.length
          ? or(inArray(credentialChanges.id, ids), swapping)
          : swapping,
      );
  }

  /** Every change that has a hand on this credential, over or not. */
  async listForCredential(credentialId: number): Promise<ChangeRecord[]> {
    return this.context.drizzle
      .select()
      .from(credentialChanges)
      .where(
        or(
          eq(credentialChanges.credentialId, credentialId),
          eq(credentialChanges.newCredentialId, credentialId),
          eq(credentialChanges.oldCredentialId, credentialId),
        ),
      );
  }

  /**
   * The change that still needs this credential as it is: one that did not
   * end, or that has hosts nobody knows the login of.
   */
  async findOpenFor(credentialId: number): Promise<ChangeRecord | null> {
    for (const change of await this.listForCredential(credentialId)) {
      if (change.status !== "ended") return change;
      const rows = await this.listHosts(change.id);
      if (rows.some((row) => UNSETTLED.includes(row.state))) return change;
    }
    return null;
  }

  async update(
    id: string,
    values: Partial<
      Pick<
        ChangeRecord,
        "status" | "phase" | "newCredentialId" | "oldCredentialId" | "endedAt"
      >
    >,
  ): Promise<void> {
    await this.context.drizzle
      .update(credentialChanges)
      .set(values)
      .where(eq(credentialChanges.id, id));
  }

  async delete(id: string): Promise<void> {
    await this.context.drizzle
      .delete(credentialChangeHosts)
      .where(eq(credentialChangeHosts.changeId, id));
    await this.context.drizzle
      .delete(credentialChanges)
      .where(eq(credentialChanges.id, id));
  }

  openLogins(change: ChangeRecord): { old: Login; next: Login } {
    const opened = DataCrypto.decryptRecordForUser(
      TABLE,
      {
        id: change.id,
        oldSecret: change.oldSecret,
        newSecret: change.newSecret,
      },
      change.userId,
    );
    return {
      old: JSON.parse(opened.oldSecret!) as Login,
      next: JSON.parse(opened.newSecret!) as Login,
    };
  }

  async listHosts(changeId: string): Promise<ChangeHostRecord[]> {
    return this.context.drizzle
      .select()
      .from(credentialChangeHosts)
      .where(eq(credentialChangeHosts.changeId, changeId))
      .orderBy(asc(credentialChangeHosts.position));
  }

  async updateHosts(
    ids: number[],
    values: Partial<
      Pick<ChangeHostRecord, "state" | "reason" | "hadNewKey" | "followed">
    >,
  ): Promise<void> {
    if (ids.length === 0) return;
    await this.context.drizzle
      .update(credentialChangeHosts)
      .set({ ...values, updatedAt: new Date().toISOString() })
      .where(inArray(credentialChangeHosts.id, ids));
  }

  async findCredentialIdBySyncId(
    userId: string,
    syncId: string,
  ): Promise<number | null> {
    const [row] = await this.context.drizzle
      .select({ id: sshCredentials.id })
      .from(sshCredentials)
      .where(
        and(
          eq(sshCredentials.userId, userId),
          eq(sshCredentials.syncId, syncId),
        ),
      )
      .limit(1);
    return row?.id ?? null;
  }

  /** Every host that signs in with a credential, whoever owns it. */
  listHostsUsing(
    credentialId: number,
  ): Promise<Array<{ hostId: number; userId: string }>> {
    return this.context.drizzle
      .select({ hostId: hosts.id, userId: hosts.userId })
      .from(hosts)
      .where(eq(hosts.credentialId, credentialId));
  }

  /** Hosts that sign in with a credential, by who owns the host. */
  async countUses(
    credentialId: number,
    ownerId: string,
  ): Promise<{ own: number; others: number }> {
    const uses = await Promise.all([
      this.context.drizzle
        .select({ userId: hosts.userId, uses: count() })
        .from(hosts)
        .where(eq(hosts.credentialId, credentialId))
        .groupBy(hosts.userId),
      this.context.drizzle
        .select({ userId: hostProtocolAuth.userId, uses: count() })
        .from(hostProtocolAuth)
        .where(eq(hostProtocolAuth.credentialId, credentialId))
        .groupBy(hostProtocolAuth.userId),
    ]);
    const total = { own: 0, others: 0 };
    for (const row of uses.flat()) {
      total[row.userId === ownerId ? "own" : "others"] += Number(row.uses);
    }
    return total;
  }

  /**
   * Gives the other logins of the owner's hosts, like RDP, another credential.
   * With a host only its own, and only those for the same user name.
   */
  async moveProtocolLogins(
    ownerId: string,
    from: number[],
    to: number,
    host?: { id: number; username: string },
  ): Promise<void> {
    if (from.length === 0) return;
    const rows = await this.context.drizzle
      .select()
      .from(hostProtocolAuth)
      .where(
        and(
          eq(hostProtocolAuth.userId, ownerId),
          inArray(hostProtocolAuth.credentialId, from),
          ...(host ? [eq(hostProtocolAuth.hostId, host.id)] : []),
        ),
      );
    const ids = rows
      .filter(
        (row) =>
          !host ||
          !row.username ||
          row.username.toLowerCase() === host.username.toLowerCase(),
      )
      .map((row) => row.id);
    if (ids.length === 0) return;
    await this.context.drizzle
      .update(hostProtocolAuth)
      .set({ credentialId: to, updatedAt: new Date().toISOString() })
      .where(inArray(hostProtocolAuth.id, ids));
  }
}
