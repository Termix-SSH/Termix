import type { PluginAuditEntry } from "../../plugins/sdk/backend.js";
import type { AuditLogFilters } from "../../database/repositories/audit-log-repository.js";
import { escapeCsvField } from "../../utils/csv.js";

export { escapeCsvField };

export type ExportFormat = "csv" | "ndjson";

/** Column order for CSV export, also the header row. */
const COLUMNS = [
  "id",
  "timestamp",
  "username",
  "userId",
  "action",
  "resourceType",
  "resourceId",
  "resourceName",
  "success",
  "ipAddress",
  "userAgent",
  "errorMessage",
  "details",
  "prevHash",
  "hash",
] as const satisfies ReadonlyArray<keyof PluginAuditEntry>;

export function csvHeader(): string {
  return `${COLUMNS.join(",")}\n`;
}

export function toCsvRows(rows: PluginAuditEntry[]): string {
  return rows
    .map(
      (row) =>
        `${COLUMNS.map((column) => escapeCsvField(row[column])).join(",")}\n`,
    )
    .join("");
}

/** One entry per line, which is what log shippers and SIEM tools expect. */
export function toNdjson(rows: PluginAuditEntry[]): string {
  return rows.map((row) => `${JSON.stringify(row)}\n`).join("");
}

export function exportFilename(format: ExportFormat, now: Date): string {
  const stamp = now.toISOString().slice(0, 19).replace(/[:T]/g, "-");
  return `termix-audit-${stamp}.${format}`;
}

export function filtersFromQuery(
  query: Record<string, unknown>,
): AuditLogFilters {
  const text = (key: string): string | undefined => {
    const value = query[key];
    return typeof value === "string" && value !== "" ? value : undefined;
  };
  const success = text("success");
  return {
    userId: text("userId"),
    action: text("action"),
    resourceType: text("resourceType"),
    success: success === undefined ? undefined : success === "true",
    startDate: text("startDate"),
    endDate: text("endDate"),
  };
}

/** A saved head as sent: { id, hash }, extra fields ignored. */
export function parseHead(body: unknown): { id: number; hash: string } | null {
  const value = body as { id?: unknown; hash?: unknown } | null;
  if (
    !value ||
    typeof value.id !== "number" ||
    !Number.isInteger(value.id) ||
    value.id < 1 ||
    typeof value.hash !== "string" ||
    !/^[0-9a-f]{64}$/.test(value.hash)
  ) {
    return null;
  }
  return { id: value.id, hash: value.hash };
}
