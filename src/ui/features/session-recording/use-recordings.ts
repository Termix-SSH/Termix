import { useCallback, useEffect, useRef, useState } from "react";
import type { Recording } from "@/types/session-recording/api";
import { listRecordings, type RecordingQuery } from "./recordings-api";

const PAGE = 100;

/** The recordings a query finds, read in pages. */
export function useRecordings(query: Omit<RecordingQuery, "limit" | "offset">) {
  const [recordings, setRecordings] = useState<Recording[]>([]);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">(
    "loading",
  );
  const asked = useRef(0);
  const count = useRef(0);
  count.current = recordings.length;
  const key = JSON.stringify(query);

  const load = useCallback(
    async (limit: number, offset: number) => {
      const ask = ++asked.current;
      try {
        const page = await listRecordings({
          ...(JSON.parse(key) as typeof query),
          limit,
          offset,
        });
        if (ask !== asked.current) return;
        setRecordings((current) =>
          offset > 0 ? [...current.slice(0, offset), ...page.logs] : page.logs,
        );
        setTotal(page.total);
        setStatus("ready");
      } catch {
        if (ask === asked.current) setStatus("failed");
      }
    },
    [key],
  );

  useEffect(() => {
    void load(PAGE, 0);
  }, [load]);

  return {
    recordings,
    total,
    status,
    /** Reads what is shown again. */
    refresh: useCallback(
      () => load(Math.min(Math.max(count.current, PAGE), 1000), 0),
      [load],
    ),
    loadMore: useCallback(() => load(PAGE, count.current), [load]),
  };
}
