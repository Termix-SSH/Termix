// The share list as a spreadsheet.
import type { createCurrentAccessReviewRepository } from "../database/repositories/factory.js";

type ShareRow = Awaited<
  ReturnType<ReturnType<typeof createCurrentAccessReviewRepository>["list"]>
>[number];

/** One CSV cell, quoted, with formula starts made harmless for spreadsheets. */
function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function accessReviewCsv(rows: ShareRow[]): string {
  const header = [
    "kind",
    "target",
    "owner",
    "user",
    "role",
    "level",
    "granted_by",
    "created_at",
    "expires_at",
    "last_used_at",
  ];
  const lines = rows.map((row) =>
    [
      row.kind,
      row.targetName,
      row.ownerUsername,
      row.granteeUsername,
      row.granteeRoleName,
      row.permissionLevel,
      row.grantedByUsername,
      row.createdAt,
      row.expiresAt,
      row.lastAccessedAt,
    ]
      .map(csvCell)
      .join(","),
  );
  return [header.join(","), ...lines].join("\r\n");
}
