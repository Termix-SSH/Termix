// Earlier versions of a stack's compose and env files, so an edit can be
// compared and set back. Content is sealed, env files hold secrets.
import { and, desc, eq, inArray } from "drizzle-orm";
import { users } from "../../database/db/schema.js";
import { fileVersions } from "./tables.js";
import type { FeatureContext } from "../types.js";

export const MAX_VERSIONS = 50;

export type VersionKind = "compose" | "env";

/**
 * create, save, restore and git: Termix wrote it. host: it was found on the
 * host, changed by something else.
 */
export type VersionOrigin = "create" | "save" | "restore" | "git" | "host";

interface Row {
  id: number;
  hostId: number;
  stack: string;
  kind: VersionKind;
  content: string;
  origin: VersionOrigin;
  savedBy: string | null;
  createdAt: string;
}

export interface VersionInfo {
  id: number;
  kind: VersionKind;
  origin: VersionOrigin;
  savedBy: string | null;
  createdAt: string;
}

interface Entry {
  hostId: number;
  stack: string;
  kind: VersionKind;
  content: string;
}

export function createFileHistory(ctx: FeatureContext) {
  const table = ctx.db.define<Row>(fileVersions);
  const ofStack = (hostId: number, stack: string) =>
    and(eq(table.hostId, hostId), eq(table.stack, stack));

  const newest = async (
    hostId: number,
    stack: string,
    kind: VersionKind,
  ): Promise<Row | null> => {
    const rows: Row[] = await ctx.db
      .client()
      .select()
      .from(table)
      .where(and(ofStack(hostId, stack), eq(table.kind, kind)))
      .orderBy(desc(table.id))
      .limit(1);
    return rows[0] ?? null;
  };

  const prune = async (hostId: number, stack: string) => {
    const rows: Array<{ id: number }> = await ctx.db
      .client()
      .select({ id: table.id })
      .from(table)
      .where(ofStack(hostId, stack))
      .orderBy(desc(table.id));
    const old = rows.slice(MAX_VERSIONS).map((row) => row.id);
    if (old.length === 0) return;
    await ctx.db.client().delete(table).where(inArray(table.id, old));
  };

  /** Keeps this content, unless it is already the newest version. */
  const record = async (
    entry: Entry,
    origin: VersionOrigin,
    savedBy: string | null = null,
  ) => {
    const last = await newest(entry.hostId, entry.stack, entry.kind);
    if (last && (await ctx.secrets.unseal(last.content)) === entry.content) {
      return;
    }
    await ctx.db
      .client()
      .insert(table)
      .values({
        hostId: entry.hostId,
        stack: entry.stack,
        kind: entry.kind,
        content: await ctx.secrets.seal(entry.content),
        origin,
        savedBy,
        createdAt: new Date().toISOString(),
      });
    await prune(entry.hostId, entry.stack);
    await ctx.db.persist();
  };

  return {
    record,

    /** Keeps what is on the host if it changed since the last kept version. */
    async noteHost(entry: Entry): Promise<void> {
      if (!(await newest(entry.hostId, entry.stack, entry.kind))) return;
      await record(entry, "host");
    },

    /** Newest first, without content, with the name of who saved each. */
    async list(hostId: number, stack: string): Promise<VersionInfo[]> {
      const rows: Row[] = await ctx.db
        .client()
        .select()
        .from(table)
        .where(ofStack(hostId, stack))
        .orderBy(desc(table.id));
      const ids = [...new Set(rows.map((row) => row.savedBy).filter(Boolean))];
      const names = new Map<string, string>();
      if (ids.length > 0) {
        try {
          const found: Array<{ id: string; username: string }> = await ctx.db
            .client()
            .select({ id: users.id, username: users.username })
            .from(users)
            .where(inArray(users.id, ids as string[]));
          for (const user of found) names.set(user.id, user.username);
        } catch {
          // A name is only for show.
        }
      }
      return rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        origin: row.origin,
        savedBy: row.savedBy ? (names.get(row.savedBy) ?? null) : null,
        createdAt: row.createdAt,
      }));
    },

    async get(
      hostId: number,
      stack: string,
      id: number,
    ): Promise<{ kind: VersionKind; content: string } | null> {
      const rows: Row[] = await ctx.db
        .client()
        .select()
        .from(table)
        .where(and(ofStack(hostId, stack), eq(table.id, id)))
        .limit(1);
      if (!rows[0]) return null;
      const content = await ctx.secrets.unseal(rows[0].content);
      return content === null ? null : { kind: rows[0].kind, content };
    },

    async forget(hostId: number, stack: string): Promise<void> {
      await ctx.db.client().delete(table).where(ofStack(hostId, stack));
      await ctx.db.persist();
    },
  };
}

export type FileHistory = ReturnType<typeof createFileHistory>;
