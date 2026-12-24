import { eq, inArray } from "drizzle-orm";
import { sshCredentialUsage } from "../db/schema.js";
import type { DatabaseContext } from "./database-context.js";
import { rowsAffected } from "./mutation-result.js";
import { insertReturning } from "./returning.js";

type SshCredentialUsageRecord = typeof sshCredentialUsage.$inferSelect;

export class SshCredentialUsageRepository {
  constructor(private readonly context: DatabaseContext) {}

  async listByUserId(userId: string): Promise<SshCredentialUsageRecord[]> {
    return this.context.drizzle
      .select()
      .from(sshCredentialUsage)
      .where(eq(sshCredentialUsage.userId, userId));
  }

  async create(
    credentialId: number,
    hostId: number,
    userId: string,
  ): Promise<SshCredentialUsageRecord> {
    const [created] = await insertReturning(this.context, sshCredentialUsage, {
      credentialId,
      hostId,
      userId,
    });
    return created;
  }

  async deleteByUserId(userId: string): Promise<number> {
    const result = await this.context.drizzle
      .delete(sshCredentialUsage)
      .where(eq(sshCredentialUsage.userId, userId));

    return rowsAffected(result);
  }

  async deleteByHostId(hostId: number): Promise<number> {
    const result = await this.context.drizzle
      .delete(sshCredentialUsage)
      .where(eq(sshCredentialUsage.hostId, hostId));

    return rowsAffected(result);
  }

  async deleteByHostIds(hostIds: number[]): Promise<number> {
    if (hostIds.length === 0) {
      return 0;
    }

    const result = await this.context.drizzle
      .delete(sshCredentialUsage)
      .where(inArray(sshCredentialUsage.hostId, hostIds));

    return rowsAffected(result);
  }
}
