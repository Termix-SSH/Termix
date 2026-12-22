import { and, desc, eq, gt, isNotNull, isNull, sql } from "drizzle-orm";
import type {
  SharePermission,
  ShareProtocol,
} from "../../../types/session-sharing/api.js";
import type { FeatureContext } from "../types.js";
import { hashToken, isHashedToken } from "./secrets.js";
import { shareParticipants, shares } from "./tables.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
// ctx.db.define hands the table back untyped. Typed at this module's edge.
type Table = any;
/* eslint-enable @typescript-eslint/no-explicit-any */

export interface ShareRow {
  id: string;
  hostId: number;
  ownerUserId: string;
  protocol: ShareProtocol;
  sessionId: string;
  tabInstanceId: string | null;
  // "room" rows are left from the plugin's meeting rooms.
  shareType: "link" | "user" | "room";
  targetUserId: string | null;
  linkToken: string | null;
  permissionLevel: SharePermission;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  lastJoinedAt: string | null;
  joinCount: number;
  passwordHash: string | null;
}

export type NewShare = Pick<
  ShareRow,
  | "id"
  | "hostId"
  | "ownerUserId"
  | "protocol"
  | "sessionId"
  | "tabInstanceId"
  | "shareType"
  | "targetUserId"
  | "permissionLevel"
  | "expiresAt"
  | "passwordHash"
> & {
  /** The plain token. Only its hash is stored. */
  linkToken: string | null;
};

export type ShareRepository = ReturnType<typeof createRepository>;

export function createRepository(ctx: Pick<FeatureContext, "db">) {
  const { db } = ctx;
  const table = db.define<Table>(shares);
  const participants = db.define<Table>(shareParticipants);

  // Expiry is stored and compared as ISO text.
  const active = () =>
    and(isNull(table.revokedAt), gt(table.expiresAt, new Date().toISOString()));
  const select = (
    where: ReturnType<typeof and>,
    limit = 500,
  ): Promise<ShareRow[]> =>
    db
      .client()
      .select()
      .from(table)
      .where(where)
      .orderBy(desc(table.createdAt))
      .limit(limit);

  return {
    /** Tokens the plugin saved before it hashed them. */
    async hashStoredTokens(): Promise<void> {
      const rows: { id: string; token: string }[] = await db
        .client()
        .select({ id: table.id, token: table.linkToken })
        .from(table)
        .where(isNotNull(table.linkToken));
      const plain = rows.filter((row) => !isHashedToken(row.token));
      for (const row of plain) {
        await db
          .client()
          .update(table)
          .set({ linkToken: hashToken(row.token) })
          .where(eq(table.id, row.id));
      }
      if (plain.length) await db.persist();
    },

    async hostExists(hostId: number): Promise<boolean> {
      const rows = await db
        .client()
        .select({ id: sql<number>`id` })
        .from(sql`ssh_data`)
        .where(sql`id = ${hostId}`);
      return rows.length > 0;
    },

    async create(share: NewShare): Promise<void> {
      await db
        .client()
        .insert(table)
        .values({
          ...share,
          linkToken: share.linkToken && hashToken(share.linkToken),
          createdAt: new Date().toISOString(),
        });
      await db.persist();
    },

    async findById(id: string): Promise<ShareRow | null> {
      return (await select(eq(table.id, id), 1))[0] ?? null;
    },

    async findActiveById(id: string): Promise<ShareRow | null> {
      return (await select(and(eq(table.id, id), active()), 1))[0] ?? null;
    },

    async findByLinkToken(token: string): Promise<ShareRow | null> {
      const rows = await select(
        and(
          eq(table.linkToken, hashToken(token)),
          eq(table.shareType, "link"),
          active(),
        ),
        1,
      );
      return rows[0] ?? null;
    },

    listActiveByOwner(userId: string): Promise<ShareRow[]> {
      return select(and(eq(table.ownerUserId, userId), active()));
    },

    listActiveForTarget(userId: string): Promise<ShareRow[]> {
      return select(
        and(
          eq(table.targetUserId, userId),
          eq(table.shareType, "user"),
          active(),
        ),
      );
    },

    /** The host's own name. Null when it has none or is gone. */
    async hostName(hostId: number): Promise<string | null> {
      const [row] = await db
        .client()
        .select({ name: sql<string | null>`name` })
        .from(sql`ssh_data`)
        .where(sql`id = ${hostId}`);
      return row?.name || null;
    },

    async revoke(id: string): Promise<void> {
      await db
        .client()
        .update(table)
        .set({ revokedAt: new Date().toISOString() })
        .where(and(eq(table.id, id), isNull(table.revokedAt)));
      await db.persist();
    },

    async recordJoin(
      shareId: string,
      userId: string | null,
      label: string,
    ): Promise<void> {
      const now = new Date().toISOString();
      await db
        .client()
        .insert(participants)
        .values({ shareId, userId, guestLabel: label, joinedAt: now });
      await db
        .client()
        .update(table)
        .set({ lastJoinedAt: now, joinCount: sql`${table.joinCount} + 1` })
        .where(eq(table.id, shareId));
      await db.persist({ lazy: true });
    },
  };
}
