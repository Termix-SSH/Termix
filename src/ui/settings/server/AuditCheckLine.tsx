import { formatDateTime } from "@/lib/format";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/badge";
import { Button } from "@/components/button";
import { DownloadIcon } from "@/components/icons";
import { Facts } from "@/components/panel-layout";
import type { AuditCheckResult } from "@/api/audit-tools-api";
import { saveFile } from "@/lib/save-file";

function downloadHash({ head, checkedAt }: AuditCheckResult) {
  if (!head) return;
  saveFile(
    `termix-audit-hash-${head.id}.json`,
    new Blob(
      [`${JSON.stringify({ ...head, savedAt: checkedAt }, null, 2)}\n`],
      {
        type: "application/json",
      },
    ),
  );
}

/** What a check of the audit log found, in one line. */
export function AuditCheckLine({ result }: { result: AuditCheckResult }) {
  const { t } = useTranslation();
  const key = (name: string) => `features.audit-tools.check.${name}`;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-2 text-small text-fg-dim"
    >
      <Badge variant={result.ok ? "ok" : "error"}>
        {result.ok ? t(key("ok")) : t(key("broken"))}
      </Badge>
      <Facts className="flex-wrap">
        {!result.ok &&
          t(key(`problem.${result.problem ?? "row_changed"}`), {
            id: result.brokenAt,
          })}
        {t(key("checked"), { count: result.checked })}
        {result.unchained > 0 && t(key("older"), { count: result.unchained })}
        {formatDateTime(result.checkedAt)}
      </Facts>
      {result.head && (
        <Button
          variant="ghost"
          title={t(key("downloadHint"))}
          onClick={() => downloadHash(result)}
        >
          <DownloadIcon />
          {t(key("download"))}
        </Button>
      )}
    </div>
  );
}
