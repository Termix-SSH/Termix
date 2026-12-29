import { randomUUID } from "node:crypto";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import type { SyncRow } from "../../plugins/sdk/backend.js";
import type { FeatureDatabase, FeatureTable } from "../types.js";
import type { SnippetRecord, SnippetRepository } from "./repository.js";

/**
 * A linked desktop's copies of snippets shared with the account. Two accounts
 * on one device can hold the same snippet and sync ids are unique, so a copy's
 * id also names its account.
 */
const copyId = (userId: string, syncId: unknown) =>
  `${String(syncId)}:${userId}`;

const textOrNull = (value: unknown) =>
  typeof value === "string" && value ? value : null;

export function createSharedCopies(
  db: FeatureDatabase,
  snippets: FeatureTable<SnippetRecord>,
  repo: SnippetRepository,
) {
  /** A snippet from before sync has no sync id until its owner syncs. */
  async function syncIdOf(id: number, current: string | null) {
    if (current) return current;
    await db
      .client()
      .update(snippets)
      .set({ syncId: randomUUID() })
      .where(and(eq(snippets.id, id), isNull(snippets.syncId)));
    return repo.findSyncIdById(id);
  }

  const copyOf = (userId: string, syncId: string) =>
    and(
      eq(snippets.userId, userId),
      eq(snippets.syncId, copyId(userId, syncId)),
      isNotNull(snippets.sharedSource),
    );

  return {
    /** What others share with the user, for their desktop. */
    async load(userId: string): Promise<SyncRow[]> {
      const roleIds = await repo.listUserRoleIds(userId);
      const rows = new Map<string, SyncRow>();
      for (const shared of await repo.listGrantedSnippets(userId, roleIds)) {
        if (shared.userId === userId) continue;
        const syncId = await syncIdOf(shared.id, shared.syncId);
        if (!syncId || rows.has(syncId)) continue;
        rows.set(syncId, {
          syncId,
          name: shared.name,
          content: shared.content,
          description: shared.description,
          folder: shared.folder,
          order: shared.order,
          isNote: shared.isNote,
          shared: {
            owner: shared.ownerUsername,
            permissionLevel: shared.permissionLevel,
            expiresAt: shared.expiresAt,
          },
        });
      }
      return [...rows.values()];
    },

    async write(userId: string, wire: SyncRow): Promise<void> {
      const values = {
        name: String(wire.name ?? ""),
        content: String(wire.content ?? ""),
        description: textOrNull(wire.description),
        folder: textOrNull(wire.folder),
        order: Number(wire.order) || 0,
        isNote: !!wire.isNote,
        sharedSource: JSON.stringify(wire.shared ?? {}),
        updatedAt: new Date().toISOString(),
      };
      const syncId = String(wire.syncId);
      const client = db.client();
      const [current] = await client
        .select({ id: snippets.id })
        .from(snippets)
        .where(copyOf(userId, syncId))
        .limit(1);
      if (current) {
        await client
          .update(snippets)
          .set(values)
          .where(eq(snippets.id, current.id));
        return;
      }
      await client
        .insert(snippets)
        .values({ ...values, userId, syncId: copyId(userId, syncId) });
    },

    async erase(userId: string, syncId: string): Promise<void> {
      await db.client().delete(snippets).where(copyOf(userId, syncId));
    },
  };
}
