import { runVisibleInterval } from "@/lib/visible-interval";
import React from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { Button, IconButton } from "@/components/button";
import {
  ClockIcon,
  CopyIcon,
  DownloadIcon,
  SyncIcon,
  TrashIcon,
} from "@/components/icons";
import { LoadingState } from "@/components/loading-state";
import { ActionRow, Pane } from "@/components/pane";
import { ToolbarSelect } from "@/components/panel-layout";
import { RowMenuButton } from "@/components/row-actions";
import { SearchBox } from "@/components/search-box";
import { useIsMobile } from "@/hooks/use-mobile";
import { copyToClipboard } from "@/lib/clipboard";
import { cn } from "@/lib/utils";
import { getErrorMessage } from "@/lib/error-message";

const FOLLOW_MS = 3000;
// More lines than this make the page crawl. Copy and download keep them all.
const RENDER_LINES = 5000;

export interface LogRequest {
  tail: number | "all";
  timestamps: boolean;
}

function tone(line: string): string {
  if (/\b(?:ERROR|FATAL|error|fatal)\b/.test(line)) return "text-error";
  if (/\b(?:WARN|WARNING|warn|warning)\b/.test(line)) return "text-warn";
  return "text-fg";
}

/**
 * Logs that follow as they come, with search, line count, timestamps,
 * copy, download and clear. Following stops when the user scrolls up and
 * picks up again at the bottom.
 */
export function LogPane({
  load,
  fileName,
  tails,
  defaultTail,
  timestamps: withTimestamps = false,
  start,
  failedKey,
}: {
  load: (options: LogRequest) => Promise<{ logs: string; truncated?: boolean }>;
  fileName: string;
  tails: number[];
  defaultTail: number;
  /** Offer the timestamps switch. */
  timestamps?: boolean;
  /** Controls before the search box, like a service picker. */
  start?: React.ReactNode;
  failedKey: string;
}) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const [lines, setLines] = React.useState<string[] | null>(null);
  const [tail, setTail] = React.useState(String(defaultTail));
  const [timestamps, setTimestamps] = React.useState(false);
  const [follow, setFollow] = React.useState(true);
  const [search, setSearch] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  // Clear hides every line up to the last one shown at that moment.
  const [clearedAfter, setClearedAfter] = React.useState<string | null>(null);
  const box = React.useRef<HTMLDivElement>(null);
  const stick = React.useRef(true);
  const asked = React.useRef(0);
  const waiting = React.useRef(false);
  const shownText = React.useRef<string | null>(null);
  const [truncated, setTruncated] = React.useState(false);

  const fetchLogs = React.useCallback(async () => {
    const ask = ++asked.current;
    waiting.current = true;
    setLoading(true);
    try {
      const read = await load({
        tail: tail === "all" ? "all" : Number(tail),
        timestamps,
      });
      if (ask !== asked.current) return;
      setTruncated(!!read.truncated);
      // Following mostly gets the same text back, which needs no new render.
      if (read.logs !== shownText.current) {
        shownText.current = read.logs;
        setLines(read.logs.split("\n").filter(Boolean));
      }
    } catch (error) {
      if (ask !== asked.current) return;
      setLines((current) => current ?? []);
      // One message, however often following fails.
      toast.error(t(failedKey, { error: getErrorMessage(error) }), {
        id: failedKey,
      });
    }
    waiting.current = false;
    setLoading(false);
  }, [load, tail, timestamps, failedKey, t]);

  React.useEffect(() => {
    void fetchLogs();
    if (!follow) return;
    return runVisibleInterval(() => {
      // Asking again would throw away the answer a slow host is still sending.
      if (!waiting.current) void fetchLogs();
    }, FOLLOW_MS);
  }, [fetchLogs, follow]);

  const all = lines ?? [];
  const cut = clearedAfter === null ? -1 : all.lastIndexOf(clearedAfter);
  const kept = cut >= 0 ? all.slice(cut + 1) : all;
  const needle = search.trim().toLowerCase();
  const visible = needle
    ? kept.filter((line) => line.toLowerCase().includes(needle))
    : kept;
  const drawn =
    visible.length > RENDER_LINES ? visible.slice(-RENDER_LINES) : visible;

  React.useLayoutEffect(() => {
    const node = box.current;
    if (node && stick.current) node.scrollTop = node.scrollHeight;
  }, [drawn.length, lines]);

  const download = () => {
    const url = URL.createObjectURL(
      new Blob([all.join("\n")], { type: "text/plain" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
  };

  const copy = async () => {
    if (await copyToClipboard(visible.join("\n"))) {
      toast.success(t("docker.logsCopied", { count: visible.length }));
    } else {
      toast.error(t("docker.failedToCopyLogs"));
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ActionRow
        end={
          <>
            <ToolbarSelect
              value={tail}
              onChange={setTail}
              label={t("docker.lines")}
              options={[
                ...tails.map((count) => ({
                  value: String(count),
                  label: t("docker.lastLines", { count }),
                })),
                { value: "all", label: t("docker.allLogs") },
              ]}
            />
            {isMobile ? (
              <RowMenuButton
                actions={[
                  ...(withTimestamps
                    ? [
                        {
                          id: "timestamps",
                          label: t("docker.timestamps"),
                          onSelect: () => setTimestamps((value) => !value),
                        },
                      ]
                    : []),
                  {
                    id: "refresh",
                    label: t("docker.refresh"),
                    onSelect: () => void fetchLogs(),
                  },
                  {
                    id: "copy",
                    label: t("docker.copyLogs"),
                    onSelect: () => void copy(),
                  },
                  {
                    id: "download",
                    label: t("docker.download"),
                    onSelect: download,
                  },
                  {
                    id: "clear",
                    label: t("docker.clear"),
                    separator: true,
                    onSelect: () => setClearedAfter(all.at(-1) ?? null),
                  },
                ]}
              />
            ) : (
              <>
                {withTimestamps && (
                  <IconButton
                    label={t("docker.timestamps")}
                    aria-pressed={timestamps}
                    onClick={() => setTimestamps((value) => !value)}
                  >
                    <ClockIcon />
                  </IconButton>
                )}
                <IconButton
                  label={t("docker.refresh")}
                  busy={loading && !follow}
                  onClick={() => void fetchLogs()}
                >
                  <SyncIcon />
                </IconButton>
                <IconButton label={t("docker.copyLogs")} onClick={copy}>
                  <CopyIcon />
                </IconButton>
                <IconButton label={t("docker.download")} onClick={download}>
                  <DownloadIcon />
                </IconButton>
                <IconButton
                  label={t("docker.clear")}
                  onClick={() => setClearedAfter(all.at(-1) ?? null)}
                >
                  <TrashIcon />
                </IconButton>
              </>
            )}
          </>
        }
      >
        {start}
        <SearchBox
          value={search}
          onChange={setSearch}
          placeholder={t("docker.filterLogs")}
          className="max-w-form-width"
        />
        <Button
          aria-pressed={follow}
          onClick={() => {
            stick.current = true;
            setFollow((value) => !value);
          }}
        >
          {t("docker.follow")}
        </Button>
        {!isMobile && (
          <span className="shrink-0 text-small text-fg-dim tabular-nums">
            {needle
              ? t("docker.linesShown", {
                  shown: visible.length,
                  total: kept.length,
                })
              : t("docker.lineCount", { count: kept.length })}
          </span>
        )}
      </ActionRow>
      <Pane edge="top" className="flex min-h-0 flex-1 flex-col">
        {lines === null ? (
          <LoadingState />
        ) : (
          <div
            ref={box}
            dir="ltr"
            role="log"
            aria-label={t("docker.logs")}
            onScroll={(event) => {
              const node = event.currentTarget;
              stick.current =
                node.scrollHeight - node.scrollTop - node.clientHeight < 8;
            }}
            className="thin-scrollbar min-h-0 flex-1 overflow-auto p-2 font-mono text-small"
          >
            {truncated && (
              <div className="text-fg-dim">{t("docker.logsTooLarge")}</div>
            )}
            {drawn.length < visible.length && (
              <div className="text-fg-dim">
                {t("docker.logsNewestShown", { count: drawn.length })}
              </div>
            )}
            {visible.length === 0 ? (
              <span className="text-fg-dim">
                {needle
                  ? t("docker.noLogsMatching")
                  : t("docker.noLogsAvailable")}
              </span>
            ) : (
              drawn.map((line, index) => (
                <div
                  key={index}
                  className={cn("whitespace-pre-wrap break-all", tone(line))}
                >
                  {line}
                </div>
              ))
            )}
          </div>
        )}
      </Pane>
    </div>
  );
}
