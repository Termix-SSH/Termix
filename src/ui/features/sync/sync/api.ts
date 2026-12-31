import { getApp } from "../app";

const authApi = {
  get: <T>(url: string, config?: unknown) => getApp().api.get<T>(url, config),
  post: <T>(url: string, body?: unknown, config?: unknown) =>
    getApp().api.post<T>(url, body, config),
  put: <T>(url: string, body?: unknown, config?: unknown) =>
    getApp().api.put<T>(url, body, config),
};

type SyncState = "idle" | "syncing" | "offline" | "error" | "signed_out";

export interface SyncProxyHeader {
  name: string;
  value: string;
  /** A saved header whose value is not sent back. */
  set?: boolean;
}

export interface SyncBasicAuth {
  username: string;
  password: string;
  set?: boolean;
}

export interface SyncClientCert {
  /** Base64 of the PFX/P12 file. Empty for a saved one. */
  pfx: string;
  passphrase: string;
  name: string | null;
  /** A saved certificate whose file is not sent back. */
  set?: boolean;
}

export interface SyncEntityInfo {
  type: string;
  owner: string;
  ownerName: string | null;
  readOnly: boolean;
  onServer: boolean;
  onDevice: boolean;
  enabled: boolean;
}

export interface SyncStatus {
  linked: boolean;
  serverUrl?: string;
  serverName?: string | null;
  serverVersion?: string | null;
  account?: {
    username?: string;
    isAdmin?: boolean;
    roles?: string[];
    permissions?: string[];
  };
  status?: SyncState;
  lastError?: string | null;
  linkedAt?: string;
  lastSyncAt?: string | null;
  pending?: number;
  conflicts?: number;
  errors?: number;
  firstSyncDone?: boolean;
  allowInvalidCertificate?: boolean;
  customHeaders?: SyncProxyHeader[];
  basicAuth?: SyncBasicAuth | null;
  clientCert?: SyncClientCert | null;
  entities: SyncEntityInfo[];
}

export type ProbeProblem =
  | "invalid_url"
  | "unreachable"
  | "tls_untrusted"
  | "basic_auth_required"
  | "client_cert_invalid"
  | "proxy_login"
  | "not_termix"
  | "sync_off"
  | "version_mismatch"
  | "different_account";

interface ProbeResult {
  ok: boolean;
  serverUrl?: string;
  name?: string;
  version?: string | null;
  problem?: ProbeProblem;
  message?: string;
}

export interface ServerTarget {
  serverUrl: string;
  customHeaders?: SyncProxyHeader[];
  basicAuth?: SyncBasicAuth | null;
  allowInvalidCertificate?: boolean;
  clientCert?: SyncClientCert | null;
}

export interface SyncConflictItem {
  id: number;
  entityType: string;
  syncId: string;
  /** Null for data there is only one of, like the preferences. */
  name: string | null;
  createdAt: string;
}

export interface SyncErrorItem {
  entityType: string;
  syncId: string;
  /** Null when this device does not know it. */
  name?: string | null;
  reason: string | null;
}

export async function getSyncStatus(): Promise<SyncStatus> {
  return (await authApi.get<SyncStatus>("/link/status")).data;
}

export async function probeServer(target: ServerTarget): Promise<ProbeResult> {
  return (await authApi.post<ProbeResult>("/link/probe", target)).data;
}

export async function getLinkPreview(): Promise<Record<string, number>> {
  return (
    (await authApi.get<{ counts?: Record<string, number> }>("/link/preview"))
      .data?.counts ?? {}
  );
}

export async function completeLink(
  input: ServerTarget & {
    token: string;
    mode: "merge" | "replace";
    serverName?: string;
  },
): Promise<SyncStatus> {
  return (await authApi.post<SyncStatus>("/link/complete", input)).data;
}

export async function reloginLink(token: string): Promise<SyncStatus> {
  return (await authApi.post<SyncStatus>("/link/relogin", { token })).data;
}

export async function unlinkServer(keepData: boolean): Promise<SyncStatus> {
  return (await authApi.post<SyncStatus>("/link/unlink", { keepData })).data;
}

export async function syncNow(): Promise<SyncStatus> {
  return (
    await authApi.post<SyncStatus>("/link/sync", {}, { timeout: 300_000 })
  ).data;
}

export async function updateSyncSettings(settings: {
  disabledTypes?: string[];
  customHeaders?: SyncProxyHeader[];
  basicAuth?: SyncBasicAuth | null;
  allowInvalidCertificate?: boolean;
  clientCert?: SyncClientCert | null;
}): Promise<SyncStatus> {
  return (await authApi.put<SyncStatus>("/link/settings", settings)).data;
}

export async function getSyncConflicts(): Promise<SyncConflictItem[]> {
  return (
    (await authApi.get<{ conflicts?: SyncConflictItem[] }>("/link/conflicts"))
      .data?.conflicts ?? []
  );
}

export async function settleSyncConflict(
  id: number,
  keep: "mine" | "server",
): Promise<void> {
  await authApi.post(`/link/conflicts/${id}`, { keep });
}

export async function settleAllSyncConflicts(
  keep: "mine" | "server",
): Promise<{ settled: number; failed: number }> {
  return (
    await authApi.post<{ settled: number; failed: number }>("/link/conflicts", {
      keep,
    })
  ).data;
}

export async function getSyncErrors(): Promise<SyncErrorItem[]> {
  return (
    (await authApi.get<{ errors?: SyncErrorItem[] }>("/link/errors")).data
      ?.errors ?? []
  );
}

export async function retrySyncErrors(): Promise<SyncStatus> {
  return (
    await authApi.post<SyncStatus>(
      "/link/errors/retry",
      {},
      { timeout: 300_000 },
    )
  ).data;
}
