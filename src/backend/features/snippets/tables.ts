import {
  adoptLegacyTable,
  boolean,
  defineTable,
  id,
  integer,
  refUser,
  text,
  timestamp,
  varchar,
} from "../../plugins/sdk/db.js";

export const snippets = adoptLegacyTable(
  "snippets",
  defineTable(
    "snippets",
    {
      id: id(),
      userId: refUser(),
      name: text().notNull(),
      content: text().notNull(),
      description: text(),
      folder: text(),
      order: integer().notNull().default(0),
      syncId: varchar().unique(),
      createdAt: timestamp().notNull().defaultNow(),
      updatedAt: timestamp().notNull().defaultNow(),
      hostFilter: text(),
      isNote: boolean().notNull().default(false),
      // Set on a linked desktop's copy of a snippet shared with the account.
      sharedSource: text(),
    },
    { indexes: [{ name: "idx_snippets_user_id", columns: ["userId"] }] },
  ),
);

export const snippetFolders = adoptLegacyTable(
  "snippet_folders",
  defineTable("snippet_folders", {
    id: id(),
    userId: refUser(),
    name: text().notNull(),
    color: text(),
    icon: text(),
    syncId: varchar().unique(),
    createdAt: timestamp().notNull().defaultNow(),
    updatedAt: timestamp().notNull().defaultNow(),
  }),
);

export const snippetAccess = adoptLegacyTable(
  "snippet_access",
  defineTable(
    "snippet_access",
    {
      id: id(),
      snippetId: integer().notNull(),
      userId: varchar(),
      roleId: integer(),
      grantedBy: refUser(),
      permissionLevel: text().notNull().default("view"),
      expiresAt: timestamp(),
      createdAt: timestamp().notNull().defaultNow(),
    },
    {
      indexes: [
        { name: "idx_snippet_access_user_id", columns: ["userId"] },
        { name: "idx_snippet_access_snippet_id", columns: ["snippetId"] },
        { name: "idx_snippet_access_role_id", columns: ["roleId"] },
      ],
    },
  ),
);

// Values are sealed with ctx.secrets.seal and never synced.
export const snippetSecrets = defineTable(
  "secrets",
  {
    id: id(),
    userId: refUser(),
    name: varchar().notNull(),
    value: text().notNull(),
    description: text(),
    createdAt: timestamp().notNull().defaultNow(),
    updatedAt: timestamp().notNull().defaultNow(),
  },
  {
    indexes: [
      {
        name: "idx_snippets_secrets_user_name",
        columns: ["userId", "name"],
        unique: true,
      },
    ],
  },
);

// How a snippet read before a change, up to MAX_VERSIONS each. Never synced.
export const snippetVersions = defineTable(
  "versions",
  {
    id: id(),
    userId: refUser(),
    snippetId: integer().notNull(),
    content: text().notNull(),
    description: text(),
    changedBy: varchar().notNull(),
    createdAt: timestamp().notNull().defaultNow(),
  },
  {
    indexes: [
      { name: "idx_snippets_versions_snippet_id", columns: ["snippetId"] },
    ],
  },
);

// userId is who it runs as. Input values are sealed.
export const snippetSchedules = defineTable(
  "schedules",
  {
    id: id(),
    userId: refUser(),
    snippetId: integer().notNull(),
    target: text().notNull(),
    repeatRule: text().notNull(),
    zone: text().notNull(),
    inputValues: text(),
    timeLimit: integer().notNull(),
    enabled: boolean().notNull().default(true),
    pinnedContent: text().notNull(),
    pinnedName: text().notNull(),
    lastState: text(),
    lastError: text(),
    createdAt: timestamp().notNull().defaultNow(),
    updatedAt: timestamp().notNull().defaultNow(),
  },
  {
    indexes: [
      { name: "idx_snippets_schedules_user_id", columns: ["userId"] },
      { name: "idx_snippets_schedules_snippet_id", columns: ["snippetId"] },
    ],
  },
);
