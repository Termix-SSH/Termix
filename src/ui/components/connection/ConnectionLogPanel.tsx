import { useEffect, useRef, useState } from "react";
import { useOptionalConnectionLog } from "@/ssh/connection-log/ConnectionLogContext.tsx";
import { useTranslation } from "react-i18next";
import { copyToClipboard } from "@/lib/clipboard.ts";
import { Button } from "@/components/button.tsx";
import { cn } from "@/lib/utils.ts";
import {
  CheckIcon as Check,
  ChevronDownIcon as ChevronDown,
  ChevronUpIcon as ChevronUp,
  CopyIcon as Copy,
} from "@/components/icons";
import { Pane, ToolRow } from "@/components/pane";
import { toast } from "sonner";

interface ConnectionLogPanelProps {
  isConnecting: boolean;
  isConnected: boolean;
  hasConnectionError: boolean;
  /** Kept for older callers. The log always sits at the bottom. */
  position?: "top" | "bottom";
  className?: string;
}

/** A dot per line, so the log reads as one column of text. */
const DOT: Record<string, string> = {
  info: "bg-fg-dim",
  success: "bg-accent",
  warning: "bg-warn",
  error: "bg-error",
};

const TEXT: Record<string, string> = {
  info: "text-fg-dim",
  success: "text-fg",
  warning: "text-warn",
  error: "text-error",
};

export function ConnectionLogPanel({
  isConnecting,
  isConnected,
  hasConnectionError,
  className,
}: ConnectionLogPanelProps) {
  const { t } = useTranslation();
  const connectionLog = useOptionalConnectionLog();
  const { logs, clearLogs, isExpanded, toggleExpanded, setIsExpanded } =
    connectionLog ?? {};
  const lastLogRef = useRef<HTMLDivElement>(null);
  const [manuallyCollapsed, setManuallyCollapsed] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (hasConnectionError && setIsExpanded) {
      setManuallyCollapsed(false);
      setIsExpanded(true);
    }
  }, [hasConnectionError, setIsExpanded]);

  useEffect(() => {
    if (isConnected && !hasConnectionError && !isConnecting && clearLogs) {
      clearLogs();
      setManuallyCollapsed(false);
    }
  }, [isConnected, hasConnectionError, isConnecting, clearLogs]);

  useEffect(() => {
    if (lastLogRef.current) {
      lastLogRef.current.scrollIntoView?.({ block: "end" });
    }
  }, [logs]);

  const shouldShow =
    !!connectionLog &&
    !isConnected &&
    (isConnecting || hasConnectionError || logs.length > 0);

  if (!shouldShow) {
    return null;
  }

  const expanded = isExpanded && !manuallyCollapsed;

  const handleToggle = () => {
    if (hasConnectionError) {
      setManuallyCollapsed((prev) => !prev);
      return;
    }
    toggleExpanded();
  };

  const copyLogsToClipboard = async () => {
    const logsText = logs
      .map((log) => {
        const time = log.timestamp.toLocaleTimeString();
        return `[${time}] [${log.type.toUpperCase()}] ${log.message}`;
      })
      .join("\n");

    const ok = await copyToClipboard(logsText);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
      toast.success(t("sshAuth.connectionLogCopied"));
    } else {
      toast.error(t("sshAuth.connectionLogCopyFailed"));
    }
  };

  return (
    <Pane
      edge="top"
      className={cn(
        "relative z-10 flex shrink-0 flex-col",
        expanded ? "h-1/2" : "h-1/4",
        className,
      )}
    >
      <ToolRow>
        <button
          type="button"
          onClick={handleToggle}
          aria-expanded={expanded}
          className="flex min-w-0 items-center gap-1 px-2 py-1 text-fg-dim hover:text-fg"
        >
          {expanded ? (
            <ChevronDown className="size-icon shrink-0" />
          ) : (
            <ChevronUp className="size-icon shrink-0" />
          )}
          <span className="text-small font-strong">
            {t("sshAuth.connectionLogTitle")}
          </span>
        </button>

        <span className="text-small tabular-nums text-fg-dim">
          {logs.length}
        </span>

        {logs.length > 0 && (
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={copyLogsToClipboard}
            title={t("sshAuth.connectionLogCopy")}
            className="ml-auto text-fg-dim"
          >
            {copied ? (
              <Check className="size-icon text-accent" />
            ) : (
              <Copy className="size-icon" />
            )}
          </Button>
        )}
      </ToolRow>

      <Pane
        edge="top"
        tabIndex={0}
        role="region"
        aria-label={t("sshAuth.connectionLogTitle")}
        className="thin-scrollbar min-h-0 flex-1 overflow-y-auto overflow-x-hidden"
      >
        {logs.length === 0 ? (
          <p className="px-3 py-4 text-small text-fg-dim">
            {isConnecting
              ? t("sshAuth.connectionLogWaiting")
              : t("sshAuth.connectionLogEmpty")}
          </p>
        ) : (
          <div className="px-2 py-1 font-mono text-small">
            {logs.map((log, index) => (
              <div
                key={log.id}
                ref={index === logs.length - 1 ? lastLogRef : null}
                className="flex items-baseline gap-2 px-1 hover:bg-hover"
              >
                <span className="shrink-0 tabular-nums text-fg-dim">
                  {log.timestamp.toLocaleTimeString([], { hour12: false })}
                </span>
                <span
                  className={cn(
                    "size-1 shrink-0 rounded-pill",
                    DOT[log.type] ?? DOT.info,
                  )}
                />
                <span
                  className={cn(
                    "min-w-0 flex-1 whitespace-pre-wrap break-all",
                    TEXT[log.type] ?? TEXT.info,
                  )}
                >
                  {log.message}
                </span>
              </div>
            ))}
          </div>
        )}
      </Pane>
    </Pane>
  );
}
