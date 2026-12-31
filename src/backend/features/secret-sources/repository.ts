import { eq, or, sql } from "drizzle-orm";
import type { FeatureDatabase, FeatureTable } from "../types.js";

export interface SecretSourceRecord {
  id: string;
  userId: string;
  name: string;
  kind: string;
  baseUrl: string;
  shared: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SecretSourceCreateInput {
  id: string;
  userId: string;
  name: string;
  kind: string;
  baseUrl: string;
  shared: boolean;
}

export interface SecretSourceUpdateInput {
  name?: string;
  baseUrl?: string;
  shared?: boolean;
}

function isLegacyTokenError(error: unknown): boolean {
  const seen: string[] = [];
  for (let e = error as { message?: string; cause?: unknown } | undefined; e;) {
    if (e.message) seen.push(e.message);
    e = e.cause as typeof e;
  }
  return /token/i.test(seen.join(" "));
}

export type SecretSourceRepository = ReturnType<
  typeof createSecretSourceRepository
>;

/**
 * Per-user secret source storage. The token is never in this table - it
 * lives in ctx.secrets under "source:<id>". A row with an id the caller
 * chose is written without RETURNING so it runs the same on all three
 * engines.
 */
export function createSecretSourceRepository(
  db: FeatureDatabase,
  table: FeatureTable<SecretSourceRecord>,
) {
  async function findById(id: string): Promise<SecretSourceRecord | null> {
    const drizzle = db.client();
    const rows = await drizzle
      .select()
      .from(table)
      .where(eq(table.id, id))
      .limit(1);
    return rows[0] ?? null;
  }

  return {
    findById,

    async listVisibleToUser(userId: string): Promise<SecretSourceRecord[]> {
      const drizzle = db.client();
      return drizzle
        .select()
        .from(table)
        .where(or(eq(table.userId, userId), eq(table.shared, true)));
    },

    async create(
      input: SecretSourceCreateInput,
      now = new Date().toISOString(),
    ): Promise<SecretSourceRecord> {
      const drizzle = db.client();
      try {
        await drizzle.insert(table).values({
          id: input.id,
          userId: input.userId,
          name: input.name,
          kind: input.kind,
          baseUrl: input.baseUrl,
          shared: input.shared,
          createdAt: now,
          updatedAt: now,
        });
      } catch (error) {
        if (!isLegacyTokenError(error)) throw error;
        // A database from 2.8 keeps its required token column, since a token
        // there may still be waiting for its owner's key to move it.
        const shared =
          db.dialect === "sqlite" ? Number(input.shared) : input.shared;
        const insert = sql`INSERT INTO ${table} (id, user_id, name, kind, base_url, shared, created_at, updated_at, token) VALUES (${input.id}, ${input.userId}, ${input.name}, ${input.kind}, ${input.baseUrl}, ${shared}, ${now}, ${now}, '')`;
        await (db.dialect === "sqlite"
          ? drizzle.run(insert)
          : // The server engines run raw SQL through execute, not run.
            (
              drizzle as unknown as {
                execute(query: typeof insert): Promise<unknown>;
              }
            ).execute(insert));
      }
      const created = await findById(input.id);
      if (!created) throw new Error("The new secret source was not saved");
      return created;
    },

    async update(
      row: SecretSourceRecord,
      input: SecretSourceUpdateInput,
      now = new Date().toISOString(),
    ): Promise<void> {
      const drizzle = db.client();
      await drizzle
        .update(table)
        .set({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.baseUrl !== undefined ? { baseUrl: input.baseUrl } : {}),
          ...(input.shared !== undefined ? { shared: input.shared } : {}),
          updatedAt: now,
        })
        .where(eq(table.id, row.id));
    },

    async deleteById(id: string): Promise<void> {
      const drizzle = db.client();
      await drizzle.delete(table).where(eq(table.id, id));
    },
  };
}
