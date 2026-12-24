import {
  boolean,
  defineTable,
  id,
  integer,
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

/** Stacks made from a Git repository. The token is in the credential. */
export const gitStacks = defineTable(
  "git_stacks",
  {
    id: id(),
    hostId: refHost(),
    stack: varchar(64).notNull(),
    url: text().notNull(),
    branch: varchar(255).notNull(),
    composePath: varchar(255).notNull(),
    credentialId: integer(),
    userId: varchar(255).notNull(),
    /** host: git on the host. termix: Termix copies the files over. */
    mode: varchar(8).notNull(),
    commitId: varchar(64).notNull(),
    remoteCommit: varchar(64),
    checkUpdates: boolean().notNull().default(true),
    checkedAt: timestamp(),
    /** The files Termix copied, only in termix mode. */
    files: text(),
    createdAt: timestamp().notNull().defaultNow(),
  },
  {
    indexes: [
      {
        name: "idx_p_docker_git_stacks_stack",
        columns: ["hostId", "stack"],
        unique: true,
      },
    ],
  },
);
