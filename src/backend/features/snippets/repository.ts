import { randomUUID } from "node:crypto";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  like,
  or,
  sql,
} from "drizzle-orm";
import { roles, userRoles, users } from "../../database/db/schema.js";
import { storedIds, wireId } from "../../sync/account-ids.js";
import type { FeatureDatabase, FeatureTable } from "../types.js";
import { isNonEmptyString } from "../../utils/values.js";

export interface SnippetRecord {
  id: number;
  userId: string;
  name: string;
  content: string;
  description: string | null;
  folder: string | null;
  order: number;
  syncId: string | null;
  createdAt: string;
  updatedAt: string;
  hostFilter: string | null;
  isNote: boolean;
  /** Set on a linked desktop's copy of a snippet shared with the account. */
  sharedSource: string | null;
}

export interface SnippetFolderRecord {
  id: number;
  userId: string;
  name: string;
  color: string | null;
  icon: string | null;
  syncId: string | null;
  createdAt: string;
  updatedAt: string;
}

interface RenameSnippetFolderResult {
  status: "renamed" | "missing" | "conflict";
}

export interface SnippetReorderUpdate {
  id: number;
  order: number;
  folder?: string;
}

interface NewSnippetInput {
  name: string;
  content: string;
  description?: string | null;
  folder?: string | null;
  order?: number | null;
  hostFilter?: unknown;
  isNote?: boolean;
}

interface SnippetUpdateInput {
  name?: string;
  content?: string;
  description?: string | null;
  folder?: string | null;
  order?: number;
  hostFilter?: unknown;
  isNote?: boolean;
}

interface UpdateSnippetResult {
  existing: SnippetRecord;
  updated: SnippetRecord;
}

interface SnippetBulkImportResult {
  snippetsImported: number;
  snippetsSkipped: number;
  snippetsUpdated: number;
  foldersImported: number;
  foldersSkipped: number;
  failed: number;
  errors: string[];
}

interface BulkImportSnippetInput {
  name?: unknown;
  content?: unknown;
  description?: string | null;
  folder?: string | null;
  order?: unknown;
  hostFilter?: string | null;
}

interface BulkImportFolderInput {
  name?: unknown;
  color?: string | null;
  icon?: string | null;
}

export interface SnippetAccessRow {
  id: number;
  snippetId: number;
  userId: string | null;
  roleId: number | null;
  grantedBy: string;
  permissionLevel: string;
  expiresAt: string | null;
  createdAt: string;
}

interface RbacAccessListItem {
  id: number;
  targetType: "user" | "role";
  userId: string | null;
  roleId: number | null;
  username: string | null;
  roleName: string | null;
  roleDisplayName: string | null;
  grantedBy: string;
  grantedByUsername: string | null;
  permissionLevel: string;
  expiresAt: string | null;
  createdAt: string;
}

type SnippetAccessTarget =
  | { targetType: "user"; targetUserId: string }
  | { targetType: "role"; targetRoleId: number };

type UpsertSnippetAccessInput = SnippetAccessTarget & {
  snippetId: number;
  grantedBy: string;
  expiresAt: string | null;
};

interface RbacSharedSnippet {
  id: number;
  name: string;
  content: string;
  description: string | null;
  folder: string | null;
  ownerUsername: string;
  permissionLevel: string;
  expiresAt: string | null;
}

interface RbacVisibleSharedSnippet extends RbacSharedSnippet {
  userId: string;
  order: number;
  createdAt: string;
  updatedAt: string;
  isNote: boolean;
}

interface RbacAccessibleSnippet extends RbacVisibleSharedSnippet {
  hostFilter: string | null;
}

function toAccessListItem(
  row: Omit<RbacAccessListItem, "targetType">,
): RbacAccessListItem {
  return { ...row, targetType: row.userId ? "user" : "role" };
}

function readSharedSource(raw: string | null) {
  const source = JSON.parse(raw || "{}") as {
    owner?: string;
    permissionLevel?: string;
    expiresAt?: string | null;
  };
  return {
    ownerUsername: source.owner ?? "",
    permissionLevel: source.permissionLevel ?? "view",
    expiresAt: source.expiresAt ?? null,
  };
}

export type SnippetRepository = ReturnType<typeof createSnippetRepository>;

/**
 * Snippet, folder and sharing storage. Written without RETURNING so it runs
 * the same on all three engines: an insert or update is read back by id/sync
 * id rather than relying on `.returning()`.
 */
export function createSnippetRepository(
  db: FeatureDatabase,
  snippets: FeatureTable<SnippetRecord>,
  folders: FeatureTable<SnippetFolderRecord>,
  access: FeatureTable<SnippetAccessRow>,
  /** Told what a snippet read before and what is being written over it. */
  onChange?: (
    before: SnippetRecord,
    after: { content?: string; description?: string | null },
    changedBy: string,
  ) => Promise<void>,
  /** Told a snippet its owner deleted. */
  onDelete?: (snippet: SnippetRecord) => Promise<void>,
) {
  /** The user's own rows, without the copies of what others share. */
  const ownedBy = (userId: string) =>
    and(eq(snippets.userId, userId), isNull(snippets.sharedSource));

  /** On a linked desktop, the copies of what others share with the account. */
  async function listCopies(userId: string, now: string) {
    const rows = await db
      .client()
      .select()
      .from(snippets)
      .where(
        and(eq(snippets.userId, userId), isNotNull(snippets.sharedSource)),
      );
    return rows
      .map((row) => ({ ...row, ...readSharedSource(row.sharedSource) }))
      .filter((row) => !row.expiresAt || row.expiresAt >= now);
  }

  async function listGrantedSnippets(
    userId: string,
    roleIds: number[],
    now = new Date().toISOString(),
  ) {
    return db
      .client()
      .select({
        id: snippets.id,
        userId: snippets.userId,
        syncId: snippets.syncId,
        name: snippets.name,
        content: snippets.content,
        description: snippets.description,
        folder: snippets.folder,
        order: snippets.order,
        createdAt: snippets.createdAt,
        updatedAt: snippets.updatedAt,
        isNote: snippets.isNote,
        ownerUsername: users.username,
        permissionLevel: access.permissionLevel,
        expiresAt: access.expiresAt,
      })
      .from(access)
      .innerJoin(snippets, eq(access.snippetId, snippets.id))
      .innerJoin(users, eq(snippets.userId, users.id))
      .where(
        and(
          userOrRoleAccessFilter(userId, roleIds),
          or(isNull(access.expiresAt), gte(access.expiresAt, now)),
        ),
      );
  }

  async function findOwnedById(
    userId: string,
    snippetId: number,
  ): Promise<SnippetRecord | null> {
    const drizzle = db.client();
    const rows = await drizzle
      .select()
      .from(snippets)
      .where(and(eq(snippets.id, snippetId), ownedBy(userId)))
      .limit(1);
    return rows[0] ?? null;
  }

  async function findFolderByName(
    userId: string,
    name: string,
  ): Promise<SnippetFolderRecord | null> {
    const drizzle = db.client();
    const rows = await drizzle
      .select()
      .from(folders)
      .where(and(eq(folders.userId, userId), eq(folders.name, name)))
      .limit(1);
    return rows[0] ?? null;
  }

  async function maxOrderForFolder(
    userId: string,
    folder: string | null,
  ): Promise<number> {
    const drizzle = db.client();
    const result = await drizzle
      .select({ maxOrder: sql<number>`MAX(${snippets.order})` })
      .from(snippets)
      .where(
        and(
          ownedBy(userId),
          folder
            ? eq(snippets.folder, folder)
            : sql`(${snippets.folder} IS NULL OR ${snippets.folder} = '')`,
        ),
      );
    return result[0]?.maxOrder ?? -1;
  }

  async function nextOrderForFolder(
    userId: string,
    folder: string,
  ): Promise<number> {
    return (await maxOrderForFolder(userId, folder || null)) + 1;
  }

  async function findByNameAndFolder(
    userId: string,
    name: string,
    folder: string | null,
  ): Promise<SnippetRecord | null> {
    const drizzle = db.client();
    const rows = await drizzle
      .select()
      .from(snippets)
      .where(
        and(
          ownedBy(userId),
          eq(snippets.name, name),
          folder
            ? eq(snippets.folder, folder)
            : sql`(${snippets.folder} IS NULL OR ${snippets.folder} = '')`,
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  function userOrRoleAccessFilter(userId: string, roleIds: number[]) {
    if (roleIds.length === 0) return eq(access.userId, userId);
    return or(eq(access.userId, userId), inArray(access.roleId, roleIds));
  }

  async function findSnippetAccess(
    snippetId: number,
    target: SnippetAccessTarget,
  ) {
    const drizzle = db.client();
    const rows = await drizzle
      .select()
      .from(access)
      .where(
        and(
          eq(access.snippetId, snippetId),
          target.targetType === "user"
            ? eq(access.userId, target.targetUserId)
            : eq(access.roleId, target.targetRoleId),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  return {
    listGrantedSnippets,

    /** Whoever owns it, for a schedule that has to know it still exists. */
    async findById(snippetId: number): Promise<SnippetRecord | null> {
      const rows = await db
        .client()
        .select()
        .from(snippets)
        .where(eq(snippets.id, snippetId))
        .limit(1);
      return rows[0] ?? null;
    },

    findOwnedById,

    async listFolders(userId: string): Promise<SnippetFolderRecord[]> {
      const drizzle = db.client();
      return drizzle
        .select()
        .from(folders)
        .where(eq(folders.userId, userId))
        .orderBy(asc(folders.name));
    },

    async listSnippetsForExport(userId: string): Promise<SnippetRecord[]> {
      const drizzle = db.client();
      return drizzle
        .select()
        .from(snippets)
        .where(ownedBy(userId))
        .orderBy(sql`coalesce(${snippets.folder}, '')`, asc(snippets.order));
    },

    async listOwnedSnippetsInFolder(
      userId: string,
      folder: string,
    ): Promise<SnippetRecord[]> {
      const drizzle = db.client();
      return drizzle
        .select()
        .from(snippets)
        .where(
          and(
            ownedBy(userId),
            or(
              eq(snippets.folder, folder),
              like(snippets.folder, `${folder} / %`),
            ),
          ),
        );
    },

    async listOwnedSnippets(userId: string): Promise<SnippetRecord[]> {
      const drizzle = db.client();
      return drizzle
        .select()
        .from(snippets)
        .where(ownedBy(userId))
        .orderBy(
          sql`CASE WHEN ${snippets.folder} IS NULL OR ${snippets.folder} = '' THEN 0 ELSE 1 END`,
          asc(snippets.folder),
          asc(snippets.order),
          sql`${snippets.updatedAt} DESC`,
        );
    },

    async reorderSnippets(
      userId: string,
      updates: SnippetReorderUpdate[],
    ): Promise<void> {
      const drizzle = db.client();
      for (const update of updates) {
        const { id, order, folder } = update;
        if (!id || order === undefined) continue;

        const updateFields: Partial<{ order: number; folder: string | null }> =
          {
            order,
          };
        if (folder !== undefined) updateFields.folder = folder?.trim() || null;

        await drizzle
          .update(snippets)
          .set(updateFields)
          .where(and(eq(snippets.id, id), ownedBy(userId)));
      }
    },

    async createSnippet(
      userId: string,
      input: NewSnippetInput,
    ): Promise<SnippetRecord> {
      const folderValue = input.folder?.trim() || "";
      const order =
        input.order === undefined || input.order === null
          ? await nextOrderForFolder(userId, folderValue)
          : input.order;

      const syncId = randomUUID();
      const drizzle = db.client();
      await drizzle.insert(snippets).values({
        syncId,
        userId,
        name: input.name.trim(),
        content: input.content.trim(),
        description: input.description?.trim() || null,
        folder: input.folder?.trim() || null,
        order,
        hostFilter: input.hostFilter ? JSON.stringify(input.hostFilter) : null,
        isNote: input.isNote ?? false,
      });

      const rows = await drizzle
        .select()
        .from(snippets)
        .where(eq(snippets.syncId, syncId))
        .limit(1);
      return rows[0];
    },

    async updateSnippet(
      userId: string,
      snippetId: number,
      input: SnippetUpdateInput,
    ): Promise<UpdateSnippetResult | null> {
      const existing = await findOwnedById(userId, snippetId);
      if (!existing) return null;

      const updateFields: Record<string, unknown> = {
        updatedAt: sql`CURRENT_TIMESTAMP`,
      };
      if (input.name !== undefined) updateFields.name = input.name.trim();
      if (input.content !== undefined)
        updateFields.content = input.content.trim();
      if (input.description !== undefined)
        updateFields.description = input.description?.trim() || null;
      if (input.folder !== undefined)
        updateFields.folder = input.folder?.trim() || null;
      if (input.order !== undefined) updateFields.order = input.order;
      if (input.hostFilter !== undefined)
        updateFields.hostFilter = input.hostFilter
          ? JSON.stringify(input.hostFilter)
          : null;
      if (input.isNote !== undefined) updateFields.isNote = input.isNote;

      const drizzle = db.client();
      await drizzle
        .update(snippets)
        .set(updateFields)
        .where(and(eq(snippets.id, snippetId), ownedBy(userId)));
      await onChange?.(existing, updateFields, userId);

      const updated = await findOwnedById(userId, snippetId);
      return { existing, updated: updated as SnippetRecord };
    },

    async deleteSnippet(
      userId: string,
      snippetId: number,
    ): Promise<SnippetRecord | null> {
      const existing = await findOwnedById(userId, snippetId);
      if (!existing) return null;

      const drizzle = db.client();
      await drizzle
        .delete(snippets)
        .where(and(eq(snippets.id, snippetId), ownedBy(userId)));
      await onDelete?.(existing);
      return existing;
    },

    async bulkImport(
      userId: string,
      snippetsToImport: unknown[] | undefined,
      foldersToImport: unknown[] | undefined,
      overwrite: boolean,
    ): Promise<SnippetBulkImportResult> {
      const results: SnippetBulkImportResult = {
        snippetsImported: 0,
        snippetsSkipped: 0,
        snippetsUpdated: 0,
        foldersImported: 0,
        foldersSkipped: 0,
        failed: 0,
        errors: [],
      };

      const drizzle = db.client();

      if (Array.isArray(foldersToImport)) {
        for (const rawFolder of foldersToImport) {
          const folder = rawFolder as BulkImportFolderInput;
          if (!isNonEmptyString(folder.name)) {
            results.failed++;
            results.errors.push(`Folder missing name`);
            continue;
          }

          const existing = await findFolderByName(userId, folder.name);
          if (existing) {
            results.foldersSkipped++;
            continue;
          }

          await drizzle.insert(folders).values({
            syncId: randomUUID(),
            userId,
            name: folder.name.trim(),
            color: folder.color?.trim() || null,
            icon: folder.icon?.trim() || null,
          });
          results.foldersImported++;
        }
      }

      if (Array.isArray(snippetsToImport)) {
        for (let i = 0; i < snippetsToImport.length; i++) {
          const snippet = snippetsToImport[i] as BulkImportSnippetInput;

          if (
            !isNonEmptyString(snippet.name) ||
            !isNonEmptyString(snippet.content)
          ) {
            results.failed++;
            results.errors.push(
              `Snippet ${i + 1}: name and content are required`,
            );
            continue;
          }

          const folderVal = snippet.folder?.trim() || null;
          const existing = await findByNameAndFolder(
            userId,
            snippet.name.trim(),
            folderVal,
          );

          if (existing) {
            if (!overwrite) {
              results.snippetsSkipped++;
              continue;
            }

            await drizzle
              .update(snippets)
              .set({
                content: snippet.content.trim(),
                description: snippet.description?.trim() || null,
                folder: folderVal,
                order:
                  typeof snippet.order === "number"
                    ? snippet.order
                    : existing.order,
                hostFilter: snippet.hostFilter || null,
                updatedAt: sql`CURRENT_TIMESTAMP`,
              })
              .where(and(eq(snippets.id, existing.id), ownedBy(userId)));
            await onChange?.(
              existing,
              {
                content: snippet.content,
                description: snippet.description ?? null,
              },
              userId,
            );
            results.snippetsUpdated++;
            continue;
          }

          const maxOrder = await maxOrderForFolder(userId, folderVal);
          await drizzle.insert(snippets).values({
            syncId: randomUUID(),
            userId,
            name: snippet.name.trim(),
            content: snippet.content.trim(),
            description: snippet.description?.trim() || null,
            folder: folderVal,
            order:
              typeof snippet.order === "number" ? snippet.order : maxOrder + 1,
            hostFilter: snippet.hostFilter || null,
          });
          results.snippetsImported++;
        }
      }
      return results;
    },

    async createFolder(
      userId: string,
      name: string,
      color: string | null | undefined,
      icon: string | null | undefined,
    ): Promise<SnippetFolderRecord | null> {
      const existing = await findFolderByName(userId, name);
      if (existing) return null;

      const syncId = randomUUID();
      const drizzle = db.client();
      await drizzle.insert(folders).values({
        syncId,
        userId,
        name: name.trim(),
        color: color?.trim() || null,
        icon: icon?.trim() || null,
      });

      const rows = await drizzle
        .select()
        .from(folders)
        .where(eq(folders.syncId, syncId))
        .limit(1);
      return rows[0] ?? null;
    },

    async updateFolderMetadata(
      userId: string,
      name: string,
      color: string | null | undefined,
      icon: string | null | undefined,
    ): Promise<SnippetFolderRecord | null> {
      const existing = await findFolderByName(userId, name);
      if (!existing) return null;

      const updateFields: Record<string, unknown> = {
        updatedAt: sql`CURRENT_TIMESTAMP`,
      };
      if (color !== undefined) updateFields.color = color?.trim() || null;
      if (icon !== undefined) updateFields.icon = icon?.trim() || null;

      const drizzle = db.client();
      await drizzle
        .update(folders)
        .set(updateFields)
        .where(and(eq(folders.userId, userId), eq(folders.name, name)));

      return findFolderByName(userId, name);
    },

    async renameFolder(
      userId: string,
      oldName: string,
      newName: string,
    ): Promise<RenameSnippetFolderResult> {
      const existing = await findFolderByName(userId, oldName);
      if (!existing) return { status: "missing" };

      const nameExists = await findFolderByName(userId, newName);
      if (nameExists) return { status: "conflict" };

      const drizzle = db.client();
      await drizzle
        .update(folders)
        .set({ name: newName, updatedAt: sql`CURRENT_TIMESTAMP` })
        .where(and(eq(folders.userId, userId), eq(folders.name, oldName)));

      await drizzle
        .update(snippets)
        .set({ folder: newName })
        .where(and(ownedBy(userId), eq(snippets.folder, oldName)));
      return { status: "renamed" };
    },

    /** Snippets name their folder, so others with the name of this one go. */
    async dropNamesakes(userId: string, keptId: number): Promise<void> {
      const mine = await this.listFolders(userId);
      const kept = mine.find((folder) => folder.id === keptId);
      const extra = mine.filter(
        ({ id, name }) => id !== keptId && name === kept?.name,
      );
      if (extra.length === 0) return;
      await db
        .client()
        .delete(folders)
        .where(
          inArray(
            folders.id,
            extra.map(({ id }) => id),
          ),
        );
    },

    async deleteFolder(
      userId: string,
      name: string,
    ): Promise<{ syncId: string | null } | null> {
      const drizzle = db.client();
      await drizzle
        .update(snippets)
        .set({ folder: null })
        .where(and(ownedBy(userId), eq(snippets.folder, name)));

      const existing = await findFolderByName(userId, name);
      if (!existing) {
        return null;
      }

      await drizzle
        .delete(folders)
        .where(and(eq(folders.userId, userId), eq(folders.name, name)));
      return { syncId: existing.syncId };
    },

    /** Wipes a user's snippets and folders, for the password-reset data-wipe flow. */
    async deleteByUserId(userId: string): Promise<void> {
      const drizzle = db.client();
      await drizzle.delete(snippets).where(eq(snippets.userId, userId));
      await drizzle.delete(folders).where(eq(folders.userId, userId));
    },

    // Sharing (moved from core's RbacAccessRepository)

    async listSnippetAccess(snippetId: number): Promise<RbacAccessListItem[]> {
      const drizzle = db.client();
      const rows = await drizzle
        .select({
          id: access.id,
          userId: access.userId,
          roleId: access.roleId,
          username: users.username,
          roleName: roles.name,
          roleDisplayName: roles.displayName,
          grantedBy: access.grantedBy,
          grantedByUsername: sql<
            string | null
          >`(SELECT username FROM users WHERE id = ${access.grantedBy})`,
          permissionLevel: access.permissionLevel,
          expiresAt: access.expiresAt,
          createdAt: access.createdAt,
        })
        .from(access)
        .leftJoin(users, eq(access.userId, users.id))
        .leftJoin(roles, eq(access.roleId, roles.id))
        .where(eq(access.snippetId, snippetId))
        .orderBy(desc(access.createdAt));

      return rows.map(toAccessListItem);
    },

    async upsertSnippetAccess(
      input: UpsertSnippetAccessInput,
    ): Promise<{ id: number; created: boolean }> {
      const existing = await findSnippetAccess(input.snippetId, input);
      const drizzle = db.client();

      if (existing) {
        await drizzle
          .update(access)
          .set({ expiresAt: input.expiresAt })
          .where(eq(access.id, existing.id));
        return { id: existing.id, created: false };
      }

      const now = new Date().toISOString();
      await drizzle.insert(access).values({
        snippetId: input.snippetId,
        userId: input.targetType === "user" ? input.targetUserId : null,
        roleId: input.targetType === "role" ? input.targetRoleId : null,
        grantedBy: input.grantedBy,
        permissionLevel: "view",
        expiresAt: input.expiresAt,
        createdAt: now,
      });

      const created = await findSnippetAccess(input.snippetId, input);
      return { id: created!.id, created: true };
    },

    async revokeSnippetAccess(
      accessId: number,
      snippetId: number,
    ): Promise<void> {
      const drizzle = db.client();
      await drizzle
        .delete(access)
        .where(and(eq(access.id, accessId), eq(access.snippetId, snippetId)));
    },

    async listSharedSnippets(
      userId: string,
      roleIds: number[],
      now = new Date().toISOString(),
    ): Promise<RbacSharedSnippet[]> {
      const drizzle = db.client();

      const directShared = await drizzle
        .select({
          id: snippets.id,
          name: snippets.name,
          content: snippets.content,
          description: snippets.description,
          folder: snippets.folder,
          ownerUsername: users.username,
          permissionLevel: access.permissionLevel,
          expiresAt: access.expiresAt,
        })
        .from(access)
        .innerJoin(snippets, eq(access.snippetId, snippets.id))
        .innerJoin(users, eq(snippets.userId, users.id))
        .where(
          and(
            eq(access.userId, userId),
            or(isNull(access.expiresAt), gte(access.expiresAt, now)),
          ),
        );

      const copies = (await listCopies(userId, now)).map((copy) => ({
        id: copy.id,
        name: copy.name,
        content: copy.content,
        description: copy.description,
        folder: copy.folder,
        ownerUsername: copy.ownerUsername,
        permissionLevel: copy.permissionLevel,
        expiresAt: copy.expiresAt,
      }));
      if (roleIds.length === 0) return [...directShared, ...copies];

      const directIds = new Set(directShared.map((s) => s.id));
      const roleShared = await drizzle
        .select({
          id: snippets.id,
          name: snippets.name,
          content: snippets.content,
          description: snippets.description,
          folder: snippets.folder,
          ownerUsername: users.username,
          permissionLevel: access.permissionLevel,
          expiresAt: access.expiresAt,
        })
        .from(access)
        .innerJoin(snippets, eq(access.snippetId, snippets.id))
        .innerJoin(users, eq(snippets.userId, users.id))
        .where(
          and(
            or(isNull(access.expiresAt), gte(access.expiresAt, now)),
            inArray(access.roleId, roleIds),
          ),
        );

      return [
        ...directShared,
        ...copies,
        ...roleShared.filter((s) => !directIds.has(s.id)),
      ];
    },

    async listVisibleSharedSnippets(
      userId: string,
      roleIds: number[],
      now = new Date().toISOString(),
    ): Promise<RbacVisibleSharedSnippet[]> {
      const granted = await listGrantedSnippets(userId, roleIds, now);
      const copies = await listCopies(userId, now);
      return [...granted, ...copies].map((row) => ({
        id: row.id,
        userId: row.userId,
        name: row.name,
        content: row.content,
        description: row.description,
        folder: row.folder,
        order: row.order,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        isNote: row.isNote,
        ownerUsername: row.ownerUsername,
        permissionLevel: row.permissionLevel,
        expiresAt: row.expiresAt,
      }));
    },

    async findAccessibleSharedSnippet(
      snippetId: number,
      userId: string,
      roleIds: number[],
      now = new Date().toISOString(),
    ): Promise<RbacAccessibleSnippet | null> {
      const drizzle = db.client();
      const rows = await drizzle
        .select({
          id: snippets.id,
          userId: snippets.userId,
          name: snippets.name,
          content: snippets.content,
          description: snippets.description,
          folder: snippets.folder,
          order: snippets.order,
          createdAt: snippets.createdAt,
          updatedAt: snippets.updatedAt,
          hostFilter: snippets.hostFilter,
          isNote: snippets.isNote,
          ownerUsername: users.username,
          permissionLevel: access.permissionLevel,
          expiresAt: access.expiresAt,
        })
        .from(access)
        .innerJoin(snippets, eq(access.snippetId, snippets.id))
        .innerJoin(users, eq(snippets.userId, users.id))
        .where(
          and(
            eq(access.snippetId, snippetId),
            userOrRoleAccessFilter(userId, roleIds),
            or(isNull(access.expiresAt), gte(access.expiresAt, now)),
          ),
        )
        .limit(1);
      if (rows[0]) return rows[0];

      const copies = await listCopies(userId, now);
      return copies.find((copy) => copy.id === snippetId) ?? null;
    },

    /** A snippet's sync id, for a host setting that names it over sync. */
    async findSyncIdById(snippetId: number): Promise<string | null> {
      const drizzle = db.client();
      const rows = await drizzle
        .select({ syncId: snippets.syncId, userId: snippets.userId })
        .from(snippets)
        .where(eq(snippets.id, snippetId))
        .limit(1);
      const row = rows[0];
      return row?.syncId ? wireId(row.userId, row.syncId) : null;
    },

    async findIdBySyncId(
      syncId: string,
      userId: string,
    ): Promise<number | null> {
      const drizzle = db.client();
      const rows = await drizzle
        .select({ id: snippets.id, userId: snippets.userId })
        .from(snippets)
        .where(inArray(snippets.syncId, storedIds(userId, [syncId])));
      const row = rows.find((one) => one.userId === userId) ?? rows[0];
      return row?.id ?? null;
    },

    /** A user's role ids, for the sharing filters above. */
    async listUserRoleIds(userId: string): Promise<number[]> {
      const drizzle = db.client();
      const rows = await drizzle
        .select({ roleId: userRoles.roleId })
        .from(userRoles)
        .where(eq(userRoles.userId, userId));
      return rows.map((r) => r.roleId);
    },
  };
}
