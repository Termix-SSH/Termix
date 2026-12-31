import { useCallback, useEffect, useRef, useState } from "react";
import { runTask, type TaskEvent } from "../api/tasks-api";
import { refusalOf } from "../api/tools-api";

export type SearchScope = "folder" | "subfolders" | "contents";

export interface SearchRun {
  query: string;
  root: string;
  scope: Exclude<SearchScope, "folder">;
  results: TaskEvent[];
  status: "running" | "done" | "stopped" | "error";
  error?: string;
  truncated?: boolean;
  skipped?: boolean;
}

/** A search below the open folder. It ends when the folder is left. */
export function useFileSearch(
  sessionId: string | null,
  currentPath: string,
  scope: SearchScope,
) {
  const [run, setRun] = useState<SearchRun | null>(null);
  const controller = useRef<AbortController | null>(null);

  const clear = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
    setRun(null);
  }, []);

  const stop = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
    setRun((current) =>
      current?.status === "running"
        ? { ...current, status: "stopped" }
        : current,
    );
  }, []);

  const start = useCallback(
    (query: string, wanted: SearchScope = scope) => {
      controller.current?.abort();
      if (!sessionId || wanted === "folder" || !query) return setRun(null);
      const abort = new AbortController();
      controller.current = abort;
      setRun({
        query,
        root: currentPath,
        scope: wanted,
        results: [],
        status: "running",
      });
      const update = (change: (current: SearchRun) => SearchRun) => {
        if (controller.current === abort) {
          setRun((current) => (current ? change(current) : current));
        }
      };
      runTask(
        sessionId,
        "/search",
        {
          path: currentPath,
          query,
          mode: wanted === "contents" ? "contents" : "names",
        },
        (page) =>
          update((current) => ({
            ...current,
            results: page.events.length
              ? [...current.results, ...page.events]
              : current.results,
            status: !page.done ? "running" : page.error ? "error" : "done",
            error: page.error,
            truncated: page.truncated,
            skipped: page.skipped,
          })),
        abort.signal,
      ).catch((error: unknown) => {
        update((current) => ({
          ...current,
          status: "error",
          error: refusalOf(error).code ?? "failed",
        }));
      });
    },
    [sessionId, currentPath, scope],
  );

  useEffect(() => clear, [sessionId, currentPath, clear]);

  return { run, start, stop, clear };
}
