import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DownloadIcon, PauseIcon, PlayIcon } from "@/components/icons";
import { Button } from "@/components/button";
import { ToolbarBand, ToolbarSelect } from "@/components/panel-layout";
import { SearchBox } from "@/components/search-box";
import { LoadingState } from "@/components/loading-state";
import { DIAGNOSTICS_MENU_CLASS } from "./open-diagnostics";
import { cn } from "@/lib/utils";
import { getServerLogs, type ServerLogLine } from "./diagnostics-api";

import { kit } from "@/components/kit-looks";
const POLL_MS = 2000;
const KEEP_LINES = 5000;
// Radix selects refuse an empty value.
const ALL = "__all__";

type LevelFilter = "all" | "warn" | "error";

const LEVEL_CLASS: Record<ServerLogLine["level"], string> = {
  debug: "text-fg-dim",
  info: "",
  success: "",
  warn: "text-warn",
  error: "text-error",
};

export function ServerLogsView() {
  const { t } = useTranslation();
  const [lines, setLines] = useState<ServerLogLine[] | null>(null);
  const [paused, setPaused] = useState(false);
  const [level, setLevel] = useState<LevelFilter>("all");
  const [plugin, setPlugin] = useState(ALL);
  const [search, setSearch] = useState("");
  const [failed, setFailed] = useState(false);
  const latest = useRef<number | undefined>(undefined);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    if (paused) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      if (document.visibilityState === "visible") {
        try {
          const after = latest.current;
          const result = await getServerLogs({ after });
          if (stopped) return;
          setFailed(false);
          // The numbers start over when the server does, so read it all again.
          if (after !== undefined && result.latest < after) {
            latest.current = undefined;
          } else {
            latest.current = result.latest;
            const fresh = [...result.boot, ...result.recent];
            if (after === undefined || fresh.length) {
              setLines((current) =>
                [
                  ...(after === undefined ? [] : (current ?? [])),
                  ...fresh,
                ].slice(-KEEP_LINES),
              );
            }
          }
        } catch {
          if (!stopped) setFailed(true);
        }
      }
      if (!stopped) timer = setTimeout(() => void tick(), POLL_MS);
    };
    void tick();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [paused]);

  const plugins = useMemo(() => {
    const ids = new Set<string>();
    for (const line of lines ?? []) if (line.pluginId) ids.add(line.pluginId);
    return [...ids].sort();
  }, [lines]);

  const shown = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (lines ?? []).filter(
      (line) =>
        (level === "all" ||
          line.level === "error" ||
          (level === "warn" && line.level === "warn")) &&
        (plugin === ALL || line.pluginId === plugin) &&
        (!needle || line.text.toLowerCase().includes(needle)),
    );
  }, [lines, level, plugin, search]);

  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [shown]);

  const download = () => {
    const text = shown
      .map((line) => `${line.at} ${line.level.toUpperCase()} ${line.text}`)
      .join("\n");
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `termix-server-log-${new Date().toISOString().replace(/[:]/g, "-").replace(/\..+$/, "")}.log`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ToolbarBand>
        <SearchBox
          value={search}
          onChange={setSearch}
          placeholder={t("diagnostics.logsSearch")}
          className="w-form-label md:w-list"
        />
        <ToolbarSelect
          contentClassName={DIAGNOSTICS_MENU_CLASS}
          value={level}
          onChange={setLevel}
          label={t("diagnostics.logsLevel")}
          options={[
            { value: "all", label: t("diagnostics.logsAll") },
            { value: "warn", label: t("diagnostics.logsWarn") },
            { value: "error", label: t("diagnostics.logsError") },
          ]}
        />
        <ToolbarSelect
          contentClassName={DIAGNOSTICS_MENU_CLASS}
          value={plugin}
          onChange={setPlugin}
          label={t("diagnostics.logsPlugin")}
          options={[
            { value: ALL, label: t("diagnostics.allPlugins") },
            ...plugins.map((id) => ({ value: id, label: id })),
          ]}
        />
        <div className="ms-auto flex items-center gap-2">
          <span className="text-small text-fg-dim">
            {failed
              ? t("diagnostics.logsFailed")
              : t("diagnostics.logsCount", { count: shown.length })}
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setPaused((p) => !p)}
          >
            {paused ? <PlayIcon /> : <PauseIcon />}
            {paused ? t("diagnostics.logsResume") : t("diagnostics.logsPause")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={download}
            disabled={!shown.length}
          >
            <DownloadIcon />
            {t("diagnostics.download")}
          </Button>
        </div>
      </ToolbarBand>
      {lines === null ? (
        <LoadingState className="flex-1" />
      ) : (
        <div
          ref={scroller}
          onScroll={(event) => {
            const el = event.currentTarget;
            stick.current =
              el.scrollTop + el.clientHeight >= el.scrollHeight - 20;
          }}
          dir="ltr"
          className={`min-h-0 flex-1 overflow-auto px-3 py-2 font-mono text-small thin-scrollbar ${kit.content}`}
        >
          {shown.length === 0 ? (
            <p className="text-fg-dim">{t("diagnostics.logsEmpty")}</p>
          ) : (
            shown.map((line) => (
              <div
                key={line.seq}
                className={cn(
                  "whitespace-pre-wrap break-all",
                  LEVEL_CLASS[line.level],
                )}
              >
                {line.text}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
