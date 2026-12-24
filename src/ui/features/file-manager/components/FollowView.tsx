import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { kit } from "@/components/kit-looks";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { ToolbarSelect } from "@/components/panel-layout";
import { ActionRow, Pane } from "@/components/pane";
import { SearchBox } from "@/components/search-box";
import { runTask, type TaskPage } from "../api/tasks-api";
import { refusalOf } from "../api/tools-api";
import {
  appendMarker,
  appendText,
  emptyLog,
  highlightParts,
  matchingLines,
  type LogBuffer,
} from "../lib/log-lines";

function addPage(log: LogBuffer, page: TaskPage): LogBuffer {
  let next = page.dropped ? appendMarker(log, "skipped") : log;
  for (const event of page.events) {
    if (event.kind === "text") next = appendText(next, event.data ?? "");
    else if (event.kind === "reset" || event.kind === "skipped") {
      next = appendMarker(next, event.kind);
    }
  }
  return next;
}

/** The end of a file, with what is added to it as it happens. */
export default function FollowView({
  sessionId,
  path,
}: {
  sessionId: string;
  path: string;
}) {
  const { t } = useTranslation();
  const [log, setLog] = useState(emptyLog);
  /** What was on screen when paused. */
  const [frozen, setFrozen] = useState<LogBuffer | null>(null);
  const [ended, setEnded] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState("");
  const [mode, setMode] = useState<"highlight" | "matches">("highlight");
  const [atEnd, setAtEnd] = useState(true);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const abort = new AbortController();
    setLog(emptyLog());
    setEnded(null);
    setFrozen(null);
    runTask(
      sessionId,
      "/follow",
      { path },
      (page) => {
        setLog((current) => addPage(current, page));
        if (page.done) setEnded(page.error ?? "ended");
      },
      abort.signal,
    ).catch((error: unknown) => {
      if (!abort.signal.aborted) {
        setEnded(refusalOf(error).code ?? "failed");
      }
    });
    return () => abort.abort();
  }, [sessionId, path, attempt]);

  const shown = frozen ?? log;
  const lines =
    mode === "matches" ? matchingLines(shown.lines, filter) : shown.lines;

  // Stays with the newest line unless the reader has scrolled up.
  useLayoutEffect(() => {
    const element = box.current;
    if (element && atEnd && !frozen) element.scrollTop = element.scrollHeight;
  }, [lines, atEnd, frozen]);

  const jumpToEnd = () => {
    setFrozen(null);
    setAtEnd(true);
    const element = box.current;
    if (element) element.scrollTop = element.scrollHeight;
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ActionRow>
        <SearchBox
          value={filter}
          onChange={setFilter}
          placeholder={t("fileManager.follow.filter")}
          className="min-w-control flex-1"
        />
        <ToolbarSelect<"highlight" | "matches">
          value={mode}
          onChange={setMode}
          label={t("fileManager.follow.mode")}
          options={[
            { value: "highlight", label: t("fileManager.follow.highlight") },
            { value: "matches", label: t("fileManager.follow.onlyMatches") },
          ]}
        />
        <Button
          size="sm"
          aria-pressed={!!frozen}
          onClick={() => (frozen ? jumpToEnd() : setFrozen(log))}
        >
          {frozen
            ? t("fileManager.follow.resume")
            : t("fileManager.follow.pause")}
        </Button>
        <Button size="sm" disabled={atEnd && !frozen} onClick={jumpToEnd}>
          {t("fileManager.follow.jumpToEnd")}
        </Button>
      </ActionRow>
      {ended && (
        <ActionRow
          edge="top"
          end={
            <Button size="sm" onClick={() => setAttempt((value) => value + 1)}>
              {t("fileManager.follow.retry")}
            </Button>
          }
        >
          <span className="min-w-0 text-small text-error" role="alert">
            {t(`fileManager.follow.error.${ended}`, {
              defaultValue: t("fileManager.follow.error.failed"),
            })}
          </span>
        </ActionRow>
      )}
      <Pane edge="top" className="min-h-0 flex-1 overflow-hidden">
        <div
          ref={box}
          dir="ltr"
          role="log"
          aria-live="off"
          aria-label={path}
          tabIndex={0}
          className="h-full overflow-auto thin-scrollbar p-2 font-mono text-small whitespace-pre-wrap break-all select-text"
          onScroll={(event) => {
            const element = event.currentTarget;
            setAtEnd(
              element.scrollHeight - element.scrollTop - element.clientHeight <
                8,
            );
          }}
        >
          {lines.map((line) =>
            line.marker ? (
              <div key={line.id} className="text-fg-dim">
                {t(`fileManager.follow.${line.marker}`)}
              </div>
            ) : (
              <div key={line.id}>
                {highlightParts(line.text, filter).map((part, index) =>
                  part.hit ? (
                    <mark
                      key={index}
                      className={`${kit.selected} text-selected-fg`}
                    >
                      {part.text}
                    </mark>
                  ) : (
                    part.text
                  ),
                )}
                {line.text === "" && " "}
              </div>
            ),
          )}
        </div>
      </Pane>
    </div>
  );
}
