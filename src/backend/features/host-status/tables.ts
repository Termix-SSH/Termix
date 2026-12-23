import {
  defineTable,
  id,
  real,
  refHost,
  timestamp,
  varchar,
} from "../../plugins/sdk/db.js";

/** One row each time a host's state changes. Checks are not stored. */
export const statusChanges = defineTable(
  "changes",
  {
    id: id(),
    hostId: refHost(),
    ts: timestamp().notNull().defaultNow(),
    state: varchar(16).notNull(),
    /** Flapping only: the share of the time the host was down. */
    downShare: real(),
  },
  {
    indexes: [
      { name: "idx_p_host_status_changes_host_ts", columns: ["hostId", "ts"] },
    ],
  },
);
