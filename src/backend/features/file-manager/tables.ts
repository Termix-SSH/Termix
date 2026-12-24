import {
  adoptLegacyTable,
  bigint,
  defineTable,
  id,
  refHost,
  refUser,
  text,
  timestamp,
  varchar,
} from "../../plugins/sdk/db.js";

/** Rows of the tables below. */
export interface RecentRow {
  id: number;
  userId: string;
  hostId: number;
  name: string;
  path: string;
  lastOpened: string;
}
export type PinnedRow = Omit<RecentRow, "lastOpened"> & { pinnedAt: string };
export type ShortcutRow = Omit<RecentRow, "lastOpened"> & {
  createdAt: string;
};
export interface TransferRecentRow {
  id: number;
  userId: string;
  sourceHostId: number;
  destHostId: number;
  destPath: string;
  destPathLabel: string;
  lastUsed: string;
}

/**
 * The paths and hosts a user recently opened in the file manager.
 *
 * Adopted from core's file_manager_recent, so the column and index names are
 * the legacy ones: the rename carries the existing rows and index across.
 */
export const recent = adoptLegacyTable(
  "file_manager_recent",
  defineTable(
    "recent",
    {
      id: id(),
      userId: refUser(),
      hostId: refHost(),
      name: text().notNull(),
      path: text().notNull(),
      lastOpened: timestamp().notNull().defaultNow(),
    },
    {
      indexes: [
        { name: "idx_file_manager_recent_user", columns: ["userId", "hostId"] },
      ],
    },
  ),
);

/** Paths a user pinned for quick access on a host. */
export const pinned = adoptLegacyTable(
  "file_manager_pinned",
  defineTable(
    "pinned",
    {
      id: id(),
      userId: refUser(),
      hostId: refHost(),
      name: text().notNull(),
      path: text().notNull(),
      pinnedAt: timestamp().notNull().defaultNow(),
    },
    {
      indexes: [
        {
          name: "idx_file_manager_pinned_user",
          columns: ["userId", "hostId"],
        },
      ],
    },
  ),
);

/** Named folder shortcuts a user saved on a host. */
export const shortcuts = adoptLegacyTable(
  "file_manager_shortcuts",
  defineTable(
    "shortcuts",
    {
      id: id(),
      userId: refUser(),
      hostId: refHost(),
      name: text().notNull(),
      path: text().notNull(),
      createdAt: timestamp().notNull().defaultNow(),
    },
    {
      indexes: [
        {
          name: "idx_file_manager_shortcuts_user",
          columns: ["userId", "hostId"],
        },
      ],
    },
  ),
);

/** Recently used destinations for host-to-host transfers. */
export const transferRecent = adoptLegacyTable(
  "transfer_recent",
  defineTable(
    "transfer_recent",
    {
      id: id(),
      userId: refUser(),
      sourceHostId: refHost(),
      destHostId: refHost(),
      destPath: text().notNull(),
      destPathLabel: text().notNull(),
      lastUsed: timestamp().notNull().defaultNow(),
    },
    {
      indexes: [{ name: "idx_transfer_recent_user", columns: ["userId"] }],
    },
  ),
);

/** Browser uploads that are not complete yet. */
export interface UploadRow {
  id: string;
  userId: string;
  /** Saved host and login, so a part file is only looked for where it is. */
  hostKey: string;
  directory: string;
  name: string;
  /** The part file, and the real file it becomes. */
  partPath: string;
  targetPath: string;
  size: number;
  modified: number;
  fingerprint: string;
  /** Confirmed byte ranges as JSON, see upload-ranges.ts. */
  received: string;
  createdAt: number;
  updatedAt: number;
}

export const uploads = defineTable(
  "uploads",
  {
    id: varchar(64).primaryKey(),
    userId: refUser(),
    hostKey: varchar().notNull(),
    directory: text().notNull(),
    name: text().notNull(),
    partPath: text().notNull(),
    targetPath: text().notNull(),
    size: bigint().notNull(),
    modified: bigint().notNull(),
    fingerprint: varchar(64).notNull(),
    received: text().notNull(),
    createdAt: bigint().notNull(),
    updatedAt: bigint().notNull(),
  },
  {
    indexes: [
      { name: "idx_file_manager_uploads_user", columns: ["userId", "hostKey"] },
    ],
  },
);
