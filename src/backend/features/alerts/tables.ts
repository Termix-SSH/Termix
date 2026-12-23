import {
  adoptLegacyTable,
  boolean,
  defineTable,
  encryptedText,
  id,
  integer,
  refUser,
  text,
  timestamp,
  varchar,
} from "../../plugins/sdk/db.js";

/**
 * Where a user's alerts go. The config holds webhook URLs, ntfy tokens and
 * email addresses, sealed with ctx.secrets.seal so an alert sent with no
 * acting user (a certificate that failed to renew at night) can still read it.
 * 2.8 kept channels in core's notification_channels; the upgrade copies them
 * here with their ids, which automations' notify steps still name.
 */
export const channels = defineTable(
  "channels",
  {
    id: id(),
    userId: refUser(),
    name: text().notNull(),
    type: varchar(32).notNull(),
    config: encryptedText(),
    enabled: boolean().notNull().default(true),
    createdAt: timestamp().notNull().defaultNow(),
    updatedAt: timestamp().notNull().defaultNow(),
    // JSON WeeklyWindow and SummarySettings, null when off.
    quiet: text(),
    summary: text(),
    lastSummaryAt: timestamp(),
  },
  { indexes: [{ name: "idx_alerts_channels_user", columns: ["userId"] }] },
);

/** The inbox. One row per recipient, so read state is per user. */
export const items = defineTable(
  "items",
  {
    id: id(),
    userId: refUser(),
    // The plugin that sent it, or "termix" for an announcement.
    source: varchar(64).notNull(),
    category: varchar(128).notNull(),
    severity: varchar(16).notNull(),
    title: text().notNull(),
    body: text(),
    link: text(),
    context: text(),
    dedupeKey: varchar(),
    // What each channel said when the alert was delivered.
    deliveries: text(),
    readAt: timestamp(),
    createdAt: timestamp().notNull().defaultNow(),
    // Came during maintenance. Not counted as unread.
    muted: boolean().notNull().default(false),
    // Names the trouble this alert is about, so a recovery can close it.
    problemKey: varchar(),
    resolved: boolean().notNull().default(false),
  },
  {
    indexes: [
      { name: "idx_alerts_items_user", columns: ["userId", "createdAt"] },
      { name: "idx_alerts_items_unread", columns: ["userId", "readAt"] },
      { name: "idx_alerts_items_dedupe", columns: ["userId", "dedupeKey"] },
    ],
  },
);

/** Which alerts a user sends to which of their channels. */
export const rules = defineTable(
  "rules",
  {
    id: id(),
    userId: refUser(),
    name: text().notNull(),
    // A category pattern: "*", "automations.*" or an exact category.
    pattern: varchar(128).notNull().default("*"),
    minSeverity: varchar(16).notNull().default("warning"),
    channelIds: text().notNull(),
    enabled: boolean().notNull().default(true),
    createdAt: timestamp().notNull().defaultNow(),
    repeatMinutes: integer().notNull().default(0),
    repeatCount: integer().notNull().default(0),
    escalateChannelId: integer(),
  },
  { indexes: [{ name: "idx_alerts_rules_user", columns: ["userId"] }] },
);

/** Alerts waiting for quiet hours, a summary or a maintenance window to end. */
export const held = defineTable(
  "held",
  {
    id: id(),
    userId: refUser(),
    itemId: integer().notNull(),
    // Null for maintenance, which holds it from every channel.
    channelId: integer(),
    // "maintenance", "quiet" or "summary".
    kind: varchar(16).notNull(),
    createdAt: timestamp().notNull().defaultNow(),
  },
  { indexes: [{ name: "idx_alerts_held_user", columns: ["userId"] }] },
);

/** Repeats and escalations still to come for an unread alert. */
export const followups = defineTable(
  "followups",
  {
    id: id(),
    userId: refUser(),
    itemId: integer().notNull(),
    channelIds: text().notNull(),
    escalateChannelId: integer(),
    everyMinutes: integer().notNull(),
    remaining: integer().notNull(),
    nextAt: timestamp().notNull(),
  },
  {
    indexes: [
      { name: "idx_alerts_followups_user", columns: ["userId", "itemId"] },
      { name: "idx_alerts_followups_due", columns: ["nextAt"] },
    ],
  },
);

/** Maintenance windows. Once uses startsAt/endsAt, repeating the rest. */
export const maintenance = defineTable(
  "maintenance",
  {
    id: id(),
    // Who made it.
    userId: refUser(),
    hostId: integer(),
    folder: text(),
    reason: text(),
    startsAt: timestamp(),
    endsAt: timestamp(),
    days: text(),
    fromTime: varchar(5),
    toTime: varchar(5),
    zone: varchar(64),
    createdAt: timestamp().notNull().defaultNow(),
  },
  { indexes: [{ name: "idx_alerts_maintenance_host", columns: ["hostId"] }] },
);

/**
 * Announcements a user removed from their inbox, so they are not brought
 * back. Adopted from core's dismissed_alerts, which held the same thing.
 */
export const dismissed = adoptLegacyTable(
  "dismissed_alerts",
  defineTable(
    "dismissed",
    {
      id: id(),
      userId: refUser(),
      alertId: text().notNull(),
      dismissedAt: timestamp().notNull().defaultNow(),
    },
    {
      indexes: [{ name: "idx_dismissed_alerts_user_id", columns: ["userId"] }],
    },
  ),
);
