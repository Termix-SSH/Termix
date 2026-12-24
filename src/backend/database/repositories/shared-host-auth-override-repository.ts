import { and, eq } from "drizzle-orm";
import type { AuthOverrideProtocol } from "../../../types/auth-protocols.js";
import { sharedHostAuthOverrides } from "../db/schema.js";
import type { DatabaseContext } from "./database-context.js";
import { deleteReturning, upsert } from "./returning.js";

type SharedHostAuthOverrideRecord = typeof sharedHostAuthOverrides.$inferSelect;

export type CredentialIdsByProtocol = Partial<
  Record<AuthOverrideProtocol, number>
>;

export class SharedHostAuthOverrideRepository {
  constructor(
    private readonly context: DatabaseContext,
    private readonly onWrite?: () => void | Promise<void>,
  ) {}

  async findForHostUser(
    hostId: number,
    userId: string,
    protocol: AuthOverrideProtocol,
  ): Promise<SharedHostAuthOverrideRecord | null> {
    const rows = await this.context.drizzle
      .select()
      .from(sharedHostAuthOverrides)
      .where(
        and(
          eq(sharedHostAuthOverrides.hostId, hostId),
          eq(sharedHostAuthOverrides.userId, userId),
          eq(sharedHostAuthOverrides.protocol, protocol),
        ),
      )
      .limit(1);

    return rows[0] ?? null;
  }

  /** Recipient overrides for a host keyed by protocol, in one query. */
  async listCredentialIds(
    hostId: number,
    userId: string,
  ): Promise<CredentialIdsByProtocol> {
    return (await this.listForUser(userId, hostId)).get(hostId) ?? {};
  }

  /** All of a recipient's overrides by host, or those of one host. */
  async listForUser(
    userId: string,
    hostId?: number,
  ): Promise<Map<number, CredentialIdsByProtocol>> {
    const rows = await this.context.drizzle
      .select({
        hostId: sharedHostAuthOverrides.hostId,
        protocol: sharedHostAuthOverrides.protocol,
        credentialId: sharedHostAuthOverrides.credentialId,
      })
      .from(sharedHostAuthOverrides)
      .where(
        and(
          eq(sharedHostAuthOverrides.userId, userId),
          hostId === undefined
            ? undefined
            : eq(sharedHostAuthOverrides.hostId, hostId),
        ),
      );

    const result = new Map<number, CredentialIdsByProtocol>();
    for (const row of rows) {
      if (!row.credentialId) continue;
      const ids = result.get(row.hostId) ?? {};
      ids[row.protocol as AuthOverrideProtocol] = row.credentialId;
      result.set(row.hostId, ids);
    }
    return result;
  }

  async findCredentialId(
    hostId: number,
    userId: string,
    protocol: AuthOverrideProtocol,
  ): Promise<number | null> {
    return (
      (await this.findForHostUser(hostId, userId, protocol))?.credentialId ??
      null
    );
  }

  async setCredential(
    hostId: number,
    userId: string,
    protocol: AuthOverrideProtocol,
    credentialId: number,
  ): Promise<void> {
    await upsert(
      this.context,
      sharedHostAuthOverrides,
      {
        hostId,
        userId,
        protocol,
        credentialId,
      },
      {
        target: [
          sharedHostAuthOverrides.hostId,
          sharedHostAuthOverrides.userId,
          sharedHostAuthOverrides.protocol,
        ],
        set: {
          credentialId,
          updatedAt: new Date().toISOString(),
        },
      },
    );

    await this.afterWrite();
  }

  async clearCredential(
    hostId: number,
    userId: string,
    protocol: AuthOverrideProtocol,
  ): Promise<boolean> {
    const rows = await deleteReturning(
      this.context,
      sharedHostAuthOverrides,
      and(
        eq(sharedHostAuthOverrides.hostId, hostId),
        eq(sharedHostAuthOverrides.userId, userId),
        eq(sharedHostAuthOverrides.protocol, protocol),
      ),
    );

    if (rows.length > 0) {
      await this.afterWrite();
    }
    return rows.length > 0;
  }

  private async afterWrite(): Promise<void> {
    await this.onWrite?.();
  }
}
