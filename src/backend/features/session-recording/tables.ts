import {
  adoptLegacyTable,
  bigint,
  boolean,
  defineTable,
  id,
  integer,
  text,
  timestamp,
  varchar,
} from "../../plugins/sdk/db.js";

/**
 * A recording is evidence about a host as much as a person, so it outlives
 * both: hostId is cleared by the database and userId on user.deleted, and
 * username and target keep the row readable.
 */
export const sessionRecordings = adoptLegacyTable(
  "session_recordings",
  defineTable("session_recordings", {
    id: id(),
    hostId: integer(),
    userId: varchar(),
    username: text(),
    accessId: integer(),
    startedAt: timestamp().notNull().defaultNow(),
    endedAt: timestamp(),
    duration: integer(),
    commands: text(),
    dangerousActions: text(),
    recordingPath: text(),
    protocol: text().notNull().default("ssh"),
    format: text().notNull().default("text"),
    terminatedByOwner: boolean().default(false),
    terminationReason: text(),
    // Sealed key of the file, null for a plain one.
    wrappedKey: text(),
    // SHA-256 of the plain recording, written when it ends.
    sha256: text(),
    hold: boolean().notNull().default(false),
    // Matches of the plugin's command rules, which no longer run.
    flags: text(),
    // What was connected to, for a recording with no host.
    target: text(),
    sizeBytes: bigint(),
    // Why the recording stopped before the session did, see CutShort.
    cutShort: text(),
  }),
);

/**
 * What people wrote at a point of a recording. It sits beside the file, which
 * is evidence and never changes. username stays when the account is gone.
 */
export const recordingNotes = defineTable("notes", {
  id: id(),
  recordingId: integer().notNull(),
  userId: varchar(),
  username: text(),
  // Milliseconds since the recording started.
  at: integer().notNull(),
  note: text().notNull(),
});

/** Who watched, downloaded or checked a recording, and when. */
export const recordingAccess = defineTable("access", {
  id: id(),
  recordingId: integer().notNull(),
  userId: varchar(),
  username: text(),
  action: text().notNull(),
  at: timestamp().notNull().defaultNow(),
  ip: text(),
});
