/** Saved server keys, as the known hosts routes send them. */
export type KnownHostsSkipReason =
  | "too_long"
  | "invalid"
  | "bad_key"
  | "unsupported_type"
  | "cert_authority"
  | "revoked"
  | "pattern"
  | "too_many";

export type ForgetRefusal = "not_found" | "forbidden" | "locked";

export interface ForgetResult {
  forgotten: number[];
  refused: Array<{ hostId: number; reason: ForgetRefusal }>;
}

export interface KnownHostImportResult {
  added: number;
  replaced: number;
  kept: number;
}

export interface KnownHostRow {
  hostId: number;
  name: string;
  address: string;
  port: number;
  keyType: string;
  fingerprint: string;
  firstSeen: string | null;
  changedAt: string | null;
  changedCount: number;
  trustedBy: string | null;
  canForget: boolean;
  exportable: boolean;
}

export interface KnownHostImportRow {
  hostId: number;
  name: string;
  address: string;
  port: number;
  status: "new" | "same" | "conflict";
  keyType: string;
  fingerprint: string;
  storedKeyType: string | null;
  storedFingerprint: string | null;
  canImport: boolean;
}

export interface KnownHostImportPreview {
  rows: KnownHostImportRow[];
  skipped: Array<{ line: number; reason: KnownHostsSkipReason }>;
  unmatched: number;
  truncated: boolean;
  /** Hosts whose saved key a @revoked line in the file names. */
  revokedHosts: string[];
}

