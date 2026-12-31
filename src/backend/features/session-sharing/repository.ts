import {
  and,
  desc,
  eq,
  gt,
  isNotNull,
  isNull,
  lt,
  notInArray,
  sql,
} from "drizzle-orm";
import type {
  SharePermission,
  ShareProtocol,
} from "../../../types/session-sharing/api.js";
import { hosts } from "../../database/db/schema.js";
import type { FeatureContext } from "../types.js";
import { hashToken, isHashedToken } from "./secrets.js";
import { shareParticipants, shares } from "./tables.js";

const KEEP_MS = 30 * 24 * 60 * 60 * 1000;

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

interface ParticipantRow {
  id: number;
  shareId: string;
  userId: string | null;
  guestLabel: string | null;
  joinedAt: string;
  leftAt: string | null;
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
  const table = db.define<ShareRow>(shares);
  const participants = db.define<ParticipantRow>(shareParticipants);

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
      const rows = await db
        .client()
        .select({ id: table.id, token: table.linkToken })
        .from(table)
        .where(isNotNull(table.linkToken));
      const plain = rows.flatMap(({ id, token }) =>
        token !== null && !isHashedToken(token) ? [{ id, token }] : [],
      );
      for (const row of plain) {
        await db
          .client()
          .update(table)
          .set({ linkToken: hashToken(row.token) })
          .where(eq(table.id, row.id));
      }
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
        .select({ name: hosts.name })
        .from(hosts)
        .where(eq(hosts.id, hostId));
      return row?.name || null;
    },

    async revoke(id: string): Promise<void> {
      await db
        .client()
        .update(table)
        .set({ revokedAt: new Date().toISOString() })
        .where(and(eq(table.id, id), isNull(table.revokedAt)));
    },

    /** Shares are kept a month after they ran out, with who joined them. */
    async dropOld(now = Date.now()): Promise<void> {
      const before = new Date(now - KEEP_MS).toISOString();
      await db.client().delete(table).where(lt(table.expiresAt, before));
      await db
        .client()
        .delete(participants)
        .where(
          notInArray(
            participants.shareId,
            db.client().select({ id: table.id }).from(table),
          ),
        );
    },

    /** What no foreign key takes along when an account goes. */
    async forgetUser(userId: string): Promise<void> {
      await db.client().delete(table).where(eq(table.targetUserId, userId));
      await db
        .client()
        .delete(participants)
        .where(eq(participants.userId, userId));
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
    },
  };
}
