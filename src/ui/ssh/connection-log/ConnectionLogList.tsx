import { Button } from "@/components/button";
import { CopyIcon } from "@/components/icons";
import { copyToClipboard } from "@/lib/clipboard";
import { cn } from "@/lib/utils";
import { useTranslation } from "react-i18next";
import type { LogEntry } from "@/types/connection-log";

const LOG_TONE: Record<LogEntry["type"], string> = {
  info: "text-fg-dim",
  success: "text-fg",
  warning: "text-warn",
  error: "text-error",
};

function logText(logs: LogEntry[]): string {
  return logs
    .map((entry) => {
      const details =
        typeof entry.details === "string"
          ? entry.details
          : entry.details
            ? JSON.stringify(entry.details)
            : "";
      return `[${entry.type}] ${entry.message}${details ? ` ${details}` : ""}`;
    })
    .join("\n");
}

/** A connection's log, opened under its status line. */
export function ConnectionLogList({ logs }: { logs: LogEntry[] }) {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-0 flex-col">
      <div
        role="log"
        className="thin-scrollbar flex max-h-list min-h-0 flex-col gap-1 overflow-y-auto px-3 py-2 font-mono text-small"
      >
        {logs.length === 0 && (
          <span className="text-fg-dim">{t("connection.logEmpty")}</span>
        )}
        {logs.map((entry) => (
          <span
            key={entry.id}
            className={cn("break-words", LOG_TONE[entry.type])}
          >
            {entry.message}
            {typeof entry.details === "string" && entry.details && (
              <span className="text-fg-dim"> {entry.details}</span>
            )}
          </span>
        ))}
      </div>
      <div className="flex justify-end px-3 pb-2">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => void copyToClipboard(logText(logs))}
        >
          <CopyIcon />
          {t("connection.copyLog")}
        </Button>
      </div>
    </div>
  );
}
