import {
  adoptLegacyTable,
  defineTable,
  id,
  integer,
  refHost,
  refUser,
  text,
  timestamp,
  varchar,
} from "../../plugins/sdk/db.js";

/** A grant to join one live session, for whoever has the link or one user. */
export const shares = adoptLegacyTable(
  "session_shares",
  defineTable(
    "shares",
    {
      id: varchar().primaryKey(),
      hostId: refHost(),
      ownerUserId: refUser(),
      protocol: text().notNull(),
      // Neither kind of session is a row, so there is no foreign key.
      sessionId: varchar().notNull(),
      tabInstanceId: text(),
      shareType: text().notNull(),
      targetUserId: varchar(),
      // A hash. The link itself is shown once.
      linkToken: varchar().unique(),
      permissionLevel: text().notNull().default("read-only"),
      createdAt: timestamp().notNull().defaultNow(),
      expiresAt: text().notNull(),
      revokedAt: text(),
      lastJoinedAt: text(),
      joinCount: integer().notNull().default(0),
      passwordHash: text(),
    },
    {
      indexes: [
        { name: "idx_session_shares_session_id", columns: ["sessionId"] },
        { name: "idx_session_shares_host_id", columns: ["hostId"] },
      ],
    },
  ),
);

/** Who joined through a share. */
export const shareParticipants = adoptLegacyTable(
  "session_share_participants",
  defineTable("share_participants", {
    id: id(),
    shareId: varchar().notNull(),
    userId: varchar(),
    guestLabel: text(),
    joinedAt: timestamp().notNull().defaultNow(),
    leftAt: text(),
  }),
);
