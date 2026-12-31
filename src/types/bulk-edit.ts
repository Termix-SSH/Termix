/**
 * Changing the same settings on many hosts at once (POST /host/bulk-edit).
 * A key that is left out keeps what each host has.
 */

export interface BulkEditChanges {
  credentialId?: number;
  username?: string;
  port?: number;
  jumpHosts?: Array<{ hostId: number }>;
  keepaliveInterval?: number;
  keepaliveCountMax?: number;
  allowLegacyAlgorithms?: boolean;
  agentForwarding?: boolean;
  forceKeyboardInteractive?: boolean;
  statusCheckEnabled?: boolean;
  careful?: boolean;
  /** Seconds, or null for the server's own interval. */
  statusCheckInterval?: number | null;
  /** Host settings by plugin id, such as the terminal's theme. */
  pluginSettings?: Record<string, Record<string, unknown>>;
}

export const MAX_BULK_EDIT_HOSTS = 1000;

export type BulkEditFailure =
  "denied" | "locked" | "owner_only" | "self_jump" | "shared_copy" | "failed";

export interface BulkEditResult {
  hostId: number;
  name: string | null;
  ok: boolean;
  code?: BulkEditFailure;
  error?: string;
}

export interface BulkEditResponse {
  results: BulkEditResult[];
  updated: number;
  failed: number;
}
