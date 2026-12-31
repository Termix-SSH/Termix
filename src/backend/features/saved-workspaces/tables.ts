import {
  defineTable,
  id,
  integer,
  refUser,
  text,
  timestamp,
  varchar,
} from "../../plugins/sdk/db.js";

/** One saved set of tabs and splits. The payload is JSON. */
export const workspaces = defineTable(
  "workspaces", // plugin-id-ok: this feature's own table name
  {
    id: id(),
    userId: refUser(),
    name: varchar(80).notNull(),
    payload: text().notNull(),
    sortOrder: integer().notNull().default(0),
    syncId: varchar().unique(),
    createdAt: timestamp().notNull().defaultNow(),
    updatedAt: timestamp().notNull().defaultNow(),
  },
  {
    indexes: [{ name: "idx_p_saved_workspaces_user", columns: ["userId"] }],
  },
);
