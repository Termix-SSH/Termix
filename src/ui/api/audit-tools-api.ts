import { createPluginApi, pluginFetch } from "@/lib/plugin-transport";
import type { AuditLogFilters } from "@/api/audit-log-api";

const ID = "audit-tools";
export const AUDIT_EXPORT_PERMISSION = "audit-tools.export";

export type ExportFormat = "csv" | "ndjson";

/** The whole log as a file, with the same filters as the list. */
export async function exportAuditLog(
  format: ExportFormat,
  filters: AuditLogFilters,
): Promise<{ name: string; file: Blob }> {
  const query = new URLSearchParams({ format });
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== "") query.set(key, String(value));
  }
  const response = await pluginFetch(ID, `/export?${query}`);
  if (!response.ok) throw new Error(`Export failed (${response.status})`);
  const name =
    /filename="([^"]+)"/.exec(
      response.headers.get("Content-Disposition") ?? "",
    )?.[1] ?? `termix-audit.${format}`;
  return { name, file: await response.blob() };
}

export type AuditProblem =
  "row_changed" | "row_missing" | "hash_removed" | "head_mismatch";

export interface AuditCheckResult {
  ok: boolean;
  checked: number;
  /** Entries from before the log had hashes. */
  unchained: number;
  /** The newest entry and its hash. */
  head: { id: number; hash: string } | null;
  brokenAt?: number;
  problem?: AuditProblem;
  checkedAt: string;
}

/** The server's own hourly check, null before the first one. */
export async function getLastAuditCheck(): Promise<AuditCheckResult | null> {
  return (await createPluginApi(ID).get("/chain")).data.result ?? null;
}

export async function checkAuditLog(): Promise<AuditCheckResult> {
  return (await createPluginApi(ID).post("/chain/verify")).data.result;
}

interface SavedHashResult {
  ok: boolean;
  chain: AuditCheckResult;
}

/** Whether a hash saved earlier still fits the log, in the form of a check. */
export async function compareAuditHash(saved: {
  id: number;
  hash: string;
}): Promise<AuditCheckResult> {
  const { ok, chain }: SavedHashResult = (
    await createPluginApi(ID).post("/chain/check-head", saved)
  ).data.result;
  // A broken log already says what is wrong with it.
  if (ok || !chain.ok) return chain;
  // The log fits together, so it was rewritten or cut off since the save.
  const newest = chain.head?.id ?? 0;
  return saved.id > newest
    ? { ...chain, ok, problem: "head_mismatch", brokenAt: newest + 1 }
    : { ...chain, ok, problem: "row_changed", brokenAt: saved.id };
}

export type DeliveryError =
  | "denied"
  | "status"
  | "timeout"
  | "not_found"
  | "unreachable"
  | "tls"
  | "private"
  | "invalid";

export interface DeliveryFailure {
  code: DeliveryError;
  status?: number;
}

export interface ForwardingStatus {
  state: "off" | "ok" | "failing";
  /** Where the address comes from. */
  source: "settings" | "env" | null;
  sentAt: string | null;
  failure: (DeliveryFailure & { since: string }) | null;
}

export async function getForwardingStatus(): Promise<ForwardingStatus> {
  return (await createPluginApi(ID).get("/forwarding")).data;
}

export type ForwardingTestAnswer =
  | { ok: true }
  | { ok: false; error: DeliveryFailure }
  | { ok: false; fields: Record<string, string> };

/** Sends one entry with the values from the form, saved or not. */
export async function testForwarding(values: {
  url: string;
  /** Left out: the saved one. */
  token?: string;
  allowPrivate: boolean;
}): Promise<ForwardingTestAnswer> {
  try {
    return (await createPluginApi(ID).post("/forwarding/test", values)).data;
  } catch (error) {
    const fields = (
      error as { response?: { data?: { fields?: Record<string, string> } } }
    ).response?.data?.fields;
    if (fields) return { ok: false, fields };
    throw error;
  }
}
