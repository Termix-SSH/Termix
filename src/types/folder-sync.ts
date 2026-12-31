/** What both sides of a folder sync say about their files. */

export type SyncEntryType = "file" | "folder" | "link" | "other";

export interface SyncEntry {
  /** Below the synced folder, with "/" between folders. */
  path: string;
  type: SyncEntryType;
  size: number;
  /** Milliseconds since 1970. */
  modified: number;
  /** An ignore pattern matched. What a folder holds is not listed. */
  ignored?: true;
  /** A folder that could not be read. */
  unread?: true;
}

export interface SyncSide {
  /** "Readme" and "README" are the same file here. */
  ignoreCase: boolean;
  /** Windows rules for names. */
  windows: boolean;
}

export interface SyncTree extends SyncSide {
  entries: SyncEntry[];
}

export const MAX_SYNC_ENTRIES = 200_000;
/** Files hashed in one go. */
export const MAX_HASH_FILES = 500;
export const MAX_HASH_PATH_BYTES = 60_000;
