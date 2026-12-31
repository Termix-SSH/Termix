import { and, eq, inArray, lt, or } from "drizzle-orm";
import { folderAccess, roles, users } from "../db/schema.js";
import type { DatabaseContext } from "./database-context.js";
import { likePrefix } from "./like-prefix.js";
import { insertReturning } from "./returning.js";

export type FolderAccessRecord = typeof folderAccess.$inferSelect;

interface FolderAccessListItem extends FolderAccessRecord {
  targetType: "user" | "role";
  username: string | null;
  roleName: string | null;
  roleDisplayName: string | null;
}

type FolderAccessTarget =
  | { targetType: "user"; targetUserId: string }
  | { targetType: "role"; targetRoleId: number };

/** "A / B / C" → ["A", "A / B", "A / B / C"]: a host inherits rules on every ancestor. */
export function folderAncestors(folder: string): string[] {
  const parts = folder.split(" / ");
  return parts.map((_, i) => parts.slice(0, i + 1).join(" / "));
}

/** What a folder is called after `oldName`, it or one above it, is renamed. */
export function renamedFolder(
  folder: string,
  oldName: string,
  newName: string,
): string {
  return folder === oldName ? newName : newName + folder.slice(oldName.length);
}

const targetKey = (rule: { userId: string | null; roleId: number | null }) =>
  `${rule.userId ?? ""}:${rule.roleId ?? ""}`;

export class FolderAccessRepository {
  constructor(private readonly context: DatabaseContext) {}

  async upsert(input: {
    ownerUserId: string;
    folder: string;
    grantedBy: string;
    permissionLevel: string;
    expiresAt: string | null;
    target: FolderAccessTarget;
  }): Promise<FolderAccessRecord> {
    const targetFilter =
      input.target.targetType === "user"
        ? eq(folderAccess.userId, input.target.targetUserId)
        : eq(folderAccess.roleId, input.target.targetRoleId);
    const existing = await this.context.drizzle
      .select()
      .from(folderAccess)
      .where(
        and(
          eq(folderAccess.ownerUserId, input.ownerUserId),
          eq(folderAccess.folder, input.folder),
          targetFilter,
        ),
      )
      .limit(1);
    if (existing[0]) {
      await this.context.drizzle
        .update(folderAccess)
        .set({
          permissionLevel: input.permissionLevel,
          expiresAt: input.expiresAt,
          grantedBy: input.grantedBy,
        })
        .where(eq(folderAccess.id, existing[0].id));
      return {
        ...existing[0],
        permissionLevel: input.permissionLevel,
        expiresAt: input.expiresAt,
      };
    }
    const [created] = await insertReturning(this.context, folderAccess, {
      ownerUserId: input.ownerUserId,
      folder: input.folder,
      userId:
        input.target.targetType === "user" ? input.target.targetUserId : null,
      roleId:
        input.target.targetType === "role" ? input.target.targetRoleId : null,
      grantedBy: input.grantedBy,
      permissionLevel: input.permissionLevel,
      expiresAt: input.expiresAt,
    });
    return created;
  }

  /** Rules that apply to a host in this folder: the folder's own and its ancestors'. */
  async listApplicable(
    ownerUserId: string,
    folder: string,
    now = new Date().toISOString(),
  ): Promise<FolderAccessRecord[]> {
    const rows = await this.context.drizzle
      .select()
      .from(folderAccess)
      .where(
        and(
          eq(folderAccess.ownerUserId, ownerUserId),
          inArray(folderAccess.folder, folderAncestors(folder)),
        ),
      );
    return rows.filter((row) => !row.expiresAt || row.expiresAt >= now);
  }

  async listForFolder(
    ownerUserId: string,
    folder: string,
  ): Promise<FolderAccessListItem[]> {
    const rows = await this.context.drizzle
      .select({
        rule: folderAccess,
        username: users.username,
        roleName: roles.name,
        roleDisplayName: roles.displayName,
      })
      .from(folderAccess)
      .leftJoin(users, eq(folderAccess.userId, users.id))
      .leftJoin(roles, eq(folderAccess.roleId, roles.id))
      .where(
        and(
          eq(folderAccess.ownerUserId, ownerUserId),
          eq(folderAccess.folder, folder),
        ),
      );
    return rows.map((row) => ({
      ...row.rule,
      targetType: row.rule.roleId ? ("role" as const) : ("user" as const),
      username: row.username,
      roleName: row.roleName,
      roleDisplayName: row.roleDisplayName,
    }));
  }

  async findById(
    id: number,
    ownerUserId: string,
  ): Promise<FolderAccessRecord | null> {
    const rows = await this.context.drizzle
      .select()
      .from(folderAccess)
      .where(
        and(eq(folderAccess.id, id), eq(folderAccess.ownerUserId, ownerUserId)),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  async deleteById(id: number, ownerUserId: string): Promise<void> {
    await this.context.drizzle
      .delete(folderAccess)
      .where(
        and(eq(folderAccess.id, id), eq(folderAccess.ownerUserId, ownerUserId)),
      );
  }

  async deleteExpired(now = new Date().toISOString()): Promise<void> {
    await this.context.drizzle
      .delete(folderAccess)
      .where(lt(folderAccess.expiresAt, now));
  }

  /**
   * Follows a folder rename, including subfolders. A folder that already has a
   * rule for the same person or role under the new name keeps its own.
   */
  async renameFolder(
    ownerUserId: string,
    oldName: string,
    newName: string,
  ): Promise<void> {
    const rows = await this.listTree(ownerUserId, oldName);
    if (rows.length === 0) return;
    const moving = new Set(rows.map((row) => row.id));
    const taken = new Set(
      (await this.listTree(ownerUserId, newName))
        .filter((row) => !moving.has(row.id))
        .map((row) => `${targetKey(row)}:${row.folder}`),
    );
    for (const row of rows) {
      const folder = renamedFolder(row.folder, oldName, newName);
      if (taken.has(`${targetKey(row)}:${folder}`)) {
        await this.deleteById(row.id, ownerUserId);
        continue;
      }
      await this.context.drizzle
        .update(folderAccess)
        .set({ folder })
        .where(eq(folderAccess.id, row.id));
    }
  }

  /** The rules of a folder that is gone: a new one by its name starts clean. */
  async deleteForFolder(ownerUserId: string, folder: string): Promise<void> {
    await this.context.drizzle
      .delete(folderAccess)
      .where(
        and(
          eq(folderAccess.ownerUserId, ownerUserId),
          eq(folderAccess.folder, folder),
        ),
      );
  }

  /** The rules on a folder and on the folders in it. */
  private async listTree(
    ownerUserId: string,
    folder: string,
  ): Promise<FolderAccessRecord[]> {
    return this.context.drizzle
      .select()
      .from(folderAccess)
      .where(
        and(
          eq(folderAccess.ownerUserId, ownerUserId),
          or(
            eq(folderAccess.folder, folder),
            likePrefix(folderAccess.folder, `${folder} / `),
          ),
        ),
      );
  }
}
