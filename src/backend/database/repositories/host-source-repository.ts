import { and, eq, inArray, isNotNull, ne, type SQL } from "drizzle-orm";
import { hostSourceLinks, hostSources, users } from "../db/schema.js";
import type { DatabaseContext } from "./database-context.js";
import { DataCrypto } from "../../crypto/data-crypto.js";
import { rowsAffected } from "./mutation-result.js";
import { insertReturning } from "./returning.js";

export type HostSourceRecord = typeof hostSources.$inferSelect;
type NewHostSource = Omit<
  typeof hostSources.$inferInsert,
  "id" | "createdAt" | "updatedAt"
>;
type HostSourceUpdate = Partial<Omit<NewHostSource, "userId" | "type">>;
export type HostSourceLinkRecord = typeof hostSourceLinks.$inferSelect;
export type HostSourceLinkValues = Partial<
  Omit<
    typeof hostSourceLinks.$inferInsert,
    "id" | "sourceId" | "machineId" | "createdAt"
  >
>;

const TABLE = "host_sources";

/**
 * Host sources and the machines they know. `secrets` is sealed with the
 * owner's key and the row's id, and comes back sealed: only openSecrets
 * reads it.
 */
export class HostSourceRepository {
  constructor(
    private readonly context: DatabaseContext,
    private readonly onWrite?: () => void | Promise<void>,
  ) {}

  async create(source: NewHostSource): Promise<HostSourceRecord> {
    // The secret is sealed with the row id, so it goes in once there is one.
    const { secrets, ...plain } = source;
    const [row] = await insertReturning(this.context, hostSources, plain);
    if (secrets) {
      try {
        await this.write(eq(hostSources.id, row.id), {
          secrets: this.seal(row.userId, row.id, secrets),
        });
      } catch (error) {
        await this.context.drizzle
          .delete(hostSources)
          .where(eq(hostSources.id, row.id));
        throw error;
      }
    }
    await this.onWrite?.();
    return (await this.findForUser(row.userId, row.id))!;
  }

  async findForUser(
    userId: string,
    id: number,
  ): Promise<HostSourceRecord | null> {
    const [row] = await this.context.drizzle
      .select()
      .from(hostSources)
      .where(and(eq(hostSources.id, id), eq(hostSources.userId, userId)))
      .limit(1);
    return row ?? null;
  }

  async listByUser(userId: string): Promise<HostSourceRecord[]> {
    return this.context.drizzle
      .select()
      .from(hostSources)
      .where(eq(hostSources.userId, userId))
      .orderBy(hostSources.id);
  }

  /** Sources on a schedule, without those of users whose account is off. */
  async listScheduled(): Promise<HostSourceRecord[]> {
    const rows = await this.context.drizzle
      .select({ source: hostSources, disabledAt: users.disabledAt })
      .from(hostSources)
      .innerJoin(users, eq(users.id, hostSources.userId))
      .where(eq(hostSources.keepInSync, true));
    return rows.filter((row) => !row.disabledAt).map((row) => row.source);
  }

  async update(
    userId: string,
    id: number,
    values: HostSourceUpdate,
  ): Promise<HostSourceRecord | null> {
    const next = { ...values };
    if (next.secrets) next.secrets = this.seal(userId, id, next.secrets);
    await this.write(
      and(eq(hostSources.id, id), eq(hostSources.userId, userId))!,
      { ...next, updatedAt: new Date().toISOString() },
    );
    await this.onWrite?.();
    return this.findForUser(userId, id);
  }

  async delete(userId: string, id: number): Promise<boolean> {
    const result = await this.context.drizzle
      .delete(hostSources)
      .where(and(eq(hostSources.id, id), eq(hostSources.userId, userId)));
    const deleted = rowsAffected(result) > 0;
    if (deleted) await this.onWrite?.();
    return deleted;
  }

  async deleteByUserId(userId: string): Promise<void> {
    await this.context.drizzle
      .delete(hostSources)
      .where(eq(hostSources.userId, userId));
    await this.onWrite?.();
  }

  openSecrets(source: HostSourceRecord): Record<string, string> {
    if (!source.secrets) return {};
    const opened = DataCrypto.decryptRecordForUser(
      TABLE,
      { id: source.id, secrets: source.secrets },
      source.userId,
    );
    return JSON.parse(opened.secrets) as Record<string, string>;
  }

  async listLinks(sourceIds: number[]): Promise<HostSourceLinkRecord[]> {
    if (sourceIds.length === 0) return [];
    return this.context.drizzle
      .select()
      .from(hostSourceLinks)
      .where(inArray(hostSourceLinks.sourceId, sourceIds))
      .orderBy(hostSourceLinks.id);
  }

  /** The link of a host, with the source it belongs to. */
  async findLinkOfHost(
    userId: string,
    hostId: number,
  ): Promise<{ source: HostSourceRecord; link: HostSourceLinkRecord } | null> {
    const [row] = await this.context.drizzle
      .select({ source: hostSources, link: hostSourceLinks })
      .from(hostSourceLinks)
      .innerJoin(hostSources, eq(hostSources.id, hostSourceLinks.sourceId))
      .where(
        and(eq(hostSourceLinks.hostId, hostId), eq(hostSources.userId, userId)),
      )
      .limit(1);
    return row ?? null;
  }

  /** Links with a host of the user's other sources, of any type. */
  async listOtherLinks(
    source: Pick<HostSourceRecord, "id" | "userId">,
  ): Promise<Array<{ source: HostSourceRecord; link: HostSourceLinkRecord }>> {
    return this.context.drizzle
      .select({ source: hostSources, link: hostSourceLinks })
      .from(hostSourceLinks)
      .innerJoin(hostSources, eq(hostSources.id, hostSourceLinks.sourceId))
      .where(
        and(
          eq(hostSources.userId, source.userId),
          ne(hostSources.id, source.id),
          isNotNull(hostSourceLinks.hostId),
        ),
      );
  }

  /** Adds a machine's link, or changes the one it has. */
  async saveLink(
    sourceId: number,
    machineId: string,
    values: HostSourceLinkValues,
  ): Promise<void> {
    const match = and(
      eq(hostSourceLinks.sourceId, sourceId),
      eq(hostSourceLinks.machineId, machineId),
    )!;
    const [existing] = await this.context.drizzle
      .select({ id: hostSourceLinks.id })
      .from(hostSourceLinks)
      .where(match)
      .limit(1);
    if (existing) {
      await this.context.drizzle
        .update(hostSourceLinks)
        .set(values)
        .where(eq(hostSourceLinks.id, existing.id));
    } else {
      await this.context.drizzle
        .insert(hostSourceLinks)
        .values({ ...values, sourceId, machineId });
    }
    await this.onWrite?.();
  }

  async deleteLink(id: number): Promise<void> {
    await this.context.drizzle
      .delete(hostSourceLinks)
      .where(eq(hostSourceLinks.id, id));
    await this.onWrite?.();
  }

  private seal(userId: string, id: number, secrets: string): string {
    return DataCrypto.encryptRecordForUser(TABLE, { id, secrets }, userId)
      .secrets;
  }

  private async write(
    where: SQL,
    values: Partial<HostSourceRecord>,
  ): Promise<void> {
    await this.context.drizzle.update(hostSources).set(values).where(where);
  }
}
