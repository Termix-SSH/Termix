import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import type { Recording } from "@/types/session-recording/api";
import { listRecordings, type RecordingQuery } from "./recordings-api";

const PAGE = 100;

/** A session that started meanwhile pushes the pages along by one. */
function withPage(shown: Recording[], page: Recording[]): Recording[] {
  const ids = new Set(shown.map(({ id }) => id));
  return [...shown, ...page.filter(({ id }) => !ids.has(id))];
}

/** The recordings a query finds, read in pages. */
export function useRecordings(query: Omit<RecordingQuery, "limit" | "offset">) {
  const { t } = useTranslation();
  const say = useRef(t);
  say.current = t;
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
          offset > 0
            ? withPage(current.slice(0, offset), page.logs)
            : page.logs,
        );
        setTotal(page.total);
        setStatus("ready");
      } catch {
        if (ask !== asked.current) return;
        // With rows on screen the empty state can't say it.
        if (count.current > 0) toast.error(say.current("list.loadFailed"));
        setStatus("failed");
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
