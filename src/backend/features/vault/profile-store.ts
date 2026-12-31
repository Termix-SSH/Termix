import { randomUUID } from "node:crypto";
import { desc, eq, inArray, or } from "drizzle-orm";
import { storedIds } from "../../sync/account-ids.js";
import type { FeatureContext, FeatureTable } from "../types.js";
import type { TokenRow } from "./token-store.js";
import type { VaultProfileConfig } from "./vault-client.js";

export const SYNC_ENTITY = "vaultProfiles";

export interface ProfileRow {
  id: number;
  userId: string;
  name: string;
  description: string | null;
  folder: string | null;
  tags: string | null;
  provider: string | null;
  vaultAddr: string;
  vaultNamespace: string | null;
  oidcMount: string | null;
  oidcRole: string | null;
  sshMount: string | null;
  sshRole: string;
  validPrincipals: string | null;
  keyType: string | null;
  shared: boolean | number;
  syncId: string | null;
  createdAt: string;
  updatedAt: string;
  fingerprint: string | null;
  provisioner: string | null;
  requireUsernamePrincipal: boolean | number;
}

export type ProfileInput = Partial<
  Omit<ProfileRow, "id" | "userId" | "syncId" | "createdAt" | "updatedAt">
>;

/** What a cached certificate depends on. */
const SIGNED_BY = [
  "provider",
  "vaultAddr",
  "vaultNamespace",
  "oidcMount",
  "oidcRole",
  "sshMount",
  "sshRole",
  "validPrincipals",
  "keyType",
] as const;

export function toConfig(row: ProfileRow): VaultProfileConfig {
  return {
    id: row.id,
    provider: row.provider ?? "vault",
    vaultAddr: row.vaultAddr,
    vaultNamespace: row.vaultNamespace ?? null,
    oidcMount: row.oidcMount ?? null,
    oidcRole: row.oidcRole ?? null,
    sshMount: row.sshMount ?? null,
    sshRole: row.sshRole,
    validPrincipals: row.validPrincipals ?? null,
    keyType: row.keyType ?? null,
    fingerprint: row.fingerprint ?? null,
    provisioner: row.provisioner ?? null,
    requireUsernamePrincipal: !!row.requireUsernamePrincipal,
  };
}

export type ProfileStore = ReturnType<typeof createProfileStore>;

export function createProfileStore(
  ctx: FeatureContext,
  table: FeatureTable<ProfileRow>,
  tokensTable: FeatureTable<TokenRow>,
) {
  async function findById(id: number): Promise<ProfileRow | null> {
    const rows = await ctx.db
      .client()
      .select()
      .from(table)
      .where(eq(table.id, id))
      .limit(1);
    return rows[0] ?? null;
  }

  /** The user's own profile first, then one somebody shared. */
  async function findBySyncId(
    userId: string,
    syncId: string,
  ): Promise<ProfileRow | null> {
    const rows = await ctx.db
      .client()
      .select()
      .from(table)
      .where(inArray(table.syncId, storedIds(userId, [syncId])));
    return rows.find((row) => row.userId === userId) ?? rows[0] ?? null;
  }

  return {
    findById,
    findBySyncId,

    /** The user's own profiles plus every shared one. */
    async listVisible(userId: string): Promise<ProfileRow[]> {
      return ctx.db
        .client()
        .select()
        .from(table)
        .where(or(eq(table.userId, userId), eq(table.shared, true)))
        .orderBy(desc(table.updatedAt));
    },

    async create(
      userId: string,
      input: ProfileInput & {
        name: string;
        vaultAddr: string;
        sshRole: string;
      },
      options: { syncId?: string } = {},
    ): Promise<ProfileRow> {
      const syncId = options.syncId ?? randomUUID();
      const now = new Date().toISOString();
      await ctx.db
        .client()
        .insert(table)
        .values({
          ...input,
          userId,
          shared: input.shared ? true : false,
          syncId,
          createdAt: now,
          updatedAt: now,
        });
      const created = await findBySyncId(userId, syncId);
      if (!created) throw new Error("The new profile was not saved");
      return created;
    },

    /** Saves the fields. Another signer or role drops the old certificates. */
    async update(id: number, input: ProfileInput): Promise<ProfileRow | null> {
      const before = await findById(id);
      await ctx.db
        .client()
        .update(table)
        .set({ ...input, updatedAt: new Date().toISOString() })
        .where(eq(table.id, id));
      const after = await findById(id);
      if (
        before &&
        after &&
        SIGNED_BY.some((key) => before[key] !== after[key])
      ) {
        await ctx.db
          .client()
          .delete(tokensTable)
          .where(eq(tokensTable.profileId, id));
      }
      return after;
    },

    /** Deletes the profile and its cached certificates. */
    async remove(row: ProfileRow): Promise<void> {
      const db = ctx.db.client();
      await db.delete(tokensTable).where(eq(tokensTable.profileId, row.id));
      await db.delete(table).where(eq(table.id, row.id));
    },
  };
}
