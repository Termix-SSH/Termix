import { formatTime } from "@/lib/format";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { CheckIcon, CopyIcon } from "@/components/icons";
import { copyToClipboard } from "@/lib/clipboard";
import { cn } from "@/lib/utils";
import type { LogEntry } from "@/types/connection-log";

const TONE: Record<LogEntry["type"], string> = {
  info: "text-fg-dim",
  success: "text-fg",
  warning: "text-warn",
  error: "text-error",
};

const DOT: Record<LogEntry["type"], string> = {
  info: "bg-fg-dim",
  success: "bg-accent",
  warning: "bg-warn",
  error: "bg-error",
};

function details(entry: LogEntry): string {
  if (typeof entry.details === "string") return entry.details;
  return entry.details ? JSON.stringify(entry.details) : "";
}

function logText(logs: readonly LogEntry[]): string {
  return logs
    .map((entry) => {
      const time = formatTime(entry.timestamp, { seconds: true });
      const extra = details(entry);
      return `[${time}] [${entry.type}] ${entry.message}${extra ? ` ${extra}` : ""}`;
    })
    .join("\n");
}

/** A connection's log lines, newest at the bottom, with a copy button. */
export function ConnectionLog({
  logs,
  waiting = false,
}: {
  logs: readonly LogEntry[];
  /** Still connecting, so an empty log says it waits. */
  waiting?: boolean;
}) {
  const { t } = useTranslation();
  const listRef = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [logs.length]);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1400);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    if (await copyToClipboard(logText(logs))) {
      setCopied(true);
      toast.success(t("connection.logCopied"));
    } else {
      toast.error(t("connection.logCopyFailed"));
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div
        ref={listRef}
        dir="ltr"
        role="log"
        tabIndex={0}
        aria-label={t("connection.logTitle")}
        className="thin-scrollbar flex max-h-list min-h-0 flex-col overflow-y-auto font-mono text-small"
      >
        {logs.length === 0 && (
          <span className="text-fg-dim">
            {waiting ? t("connection.logWaiting") : t("connection.logEmpty")}
          </span>
        )}
        {logs.map((entry) => (
          <div key={entry.id} className="flex items-baseline gap-2">
            <span className="shrink-0 tabular-nums text-fg-dim">
              {formatTime(entry.timestamp, { seconds: true })}
            </span>
            {/* The empty text keeps the dot on the first line when it wraps. */}
            <span
              aria-hidden="true"
              className="inline-flex shrink-0 items-center"
            >
              {"\u200b"}
              <span className={cn("size-1 rounded-pill", DOT[entry.type])} />
            </span>
            <span
              className={cn(
                "min-w-0 flex-1 whitespace-pre-wrap break-words",
                TONE[entry.type],
              )}
            >
              {entry.message}
              {details(entry) && (
                <span className="text-fg-dim"> {details(entry)}</span>
              )}
            </span>
          </div>
        ))}
      </div>
      {logs.length > 0 && (
        <div className="flex justify-end">
          <Button variant="ghost" size="sm" onClick={() => void copy()}>
            {copied ? <CheckIcon /> : <CopyIcon />}
            {t("connection.copyLog")}
          </Button>
        </div>
      )}
    </div>
  );
}
