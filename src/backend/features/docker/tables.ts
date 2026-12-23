import {
  defineTable,
  id,
  refHost,
  text,
  timestamp,
  varchar,
} from "../../plugins/sdk/db.js";

/**
 * Earlier versions of a stack's compose and env files. The content is sealed
 * with ctx.secrets.seal, since env files hold secrets.
 */
export const fileVersions = defineTable(
  "file_versions",
  {
    id: id(),
    hostId: refHost(),
    stack: varchar(64).notNull(),
    kind: varchar(8).notNull(),
    content: text().notNull(),
    origin: varchar(16).notNull(),
    savedBy: varchar(255),
    createdAt: timestamp().notNull().defaultNow(),
  },
  {
    indexes: [
      {
        name: "idx_p_docker_file_versions_stack",
        columns: ["hostId", "stack"],
      },
    ],
  },
);
