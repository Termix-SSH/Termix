// The stacks made from a Git repository.
import { and, eq } from "drizzle-orm";
import { gitStacks } from "../tables.js";
import type { FeatureContext } from "../../types.js";

export interface GitStack {
  id: number;
  hostId: number;
  stack: string;
  url: string;
  branch: string;
  composePath: string;
  credentialId: number | null;
  userId: string;
  mode: "host" | "termix";
  commitId: string;
  remoteCommit: string | null;
  checkUpdates: boolean;
  checkedAt: string | null;
  /** JSON of path to blob id for the files Termix copied. */
  files: string | null;
  createdAt: string;
}

export type NewGitStack = Omit<
  GitStack,
  "id" | "remoteCommit" | "checkedAt" | "createdAt" | "checkUpdates"
>;

export function createGitStore(ctx: FeatureContext) {
  const table = ctx.db.define<GitStack>(gitStacks);
  const one = (hostId: number, stack: string) =>
    and(eq(table.hostId, hostId), eq(table.stack, stack));

  return {
    async get(hostId: number, stack: string): Promise<GitStack | null> {
      const rows: GitStack[] = await ctx.db
        .client()
        .select()
        .from(table)
        .where(one(hostId, stack))
        .limit(1);
      return rows[0] ?? null;
    },

    async list(hostId: number): Promise<GitStack[]> {
      return ctx.db
        .client()
        .select()
        .from(table)
        .where(eq(table.hostId, hostId));
    },

    async add(entry: NewGitStack): Promise<void> {
      await ctx.db.client().delete(table).where(one(entry.hostId, entry.stack));
      await ctx.db
        .client()
        .insert(table)
        .values({
          ...entry,
          createdAt: new Date().toISOString(),
        });
      await ctx.db.persist();
    },

    async update(
      hostId: number,
      stack: string,
      change: Partial<
        Pick<
          GitStack,
          | "branch"
          | "credentialId"
          | "checkUpdates"
          | "commitId"
          | "remoteCommit"
          | "checkedAt"
          | "files"
        >
      >,
    ): Promise<void> {
      await ctx.db.client().update(table).set(change).where(one(hostId, stack));
      await ctx.db.persist();
    },

    async remove(hostId: number, stack: string): Promise<void> {
      await ctx.db.client().delete(table).where(one(hostId, stack));
      await ctx.db.persist();
    },
  };
}

export type GitStore = ReturnType<typeof createGitStore>;
