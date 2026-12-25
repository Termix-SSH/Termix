import { useCallback, useEffect, useRef, useState } from "react";
import { usePluginApi } from "@/app-api";
import {
  searchCommandHistory,
  subscribeCommandHistory,
  type HistoryEntry,
  type HistoryFilter,
} from "../terminal-api";

export const HISTORY_TIMES = [
  "any",
  "day",
  "week",
  "month",
  "beforeMonth",
  "beforeYear",
] as const;
export type HistoryTime = (typeof HISTORY_TIMES)[number];

const DAY_MS = 86_400_000;

function timeFilter(time: HistoryTime): Pick<HistoryFilter, "since" | "until"> {
  const ago = (days: number) =>
    new Date(Date.now() - days * DAY_MS).toISOString();
  switch (time) {
    case "day":
      return { since: ago(1) };
    case "week":
      return { since: ago(7) };
    case "month":
      return { since: ago(30) };
    case "beforeMonth":
      return { until: ago(30) };
    case "beforeYear":
      return { until: ago(365) };
    default:
      return {};
  }
}

const keyOf = (entry: HistoryEntry) => `${entry.hostId} ${entry.command}`;

/** The person's own commands a search finds, newest first, page by page. */
export function useHistory(query: {
  text: string;
  hostId?: number;
  time: HistoryTime;
  /** Off while there is nothing to ask for. */
  enabled: boolean;
}) {
  const api = usePluginApi();
  const { hostId, time, enabled } = query;
  const text = query.text.trim();
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [next, setNext] = useState<number | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">(
    "loading",
  );
  const asked = useRef(0);
  // What the shown list was asked with, so deleting takes exactly that.
  const filter = useRef<HistoryFilter>({});

  const load = useCallback(async () => {
    const ask = ++asked.current;
    const wanted: HistoryFilter = {
      ...(text ? { text } : {}),
      ...(hostId === undefined ? {} : { hostId }),
      ...timeFilter(time),
    };
    try {
      const page = await searchCommandHistory(api, wanted);
      if (ask !== asked.current) return;
      filter.current = wanted;
      setEntries(page.entries);
      setNext(page.next);
      setTotal(page.total ?? page.entries.length);
      setStatus("ready");
    } catch {
      if (ask === asked.current) setStatus("failed");
    }
  }, [api, text, hostId, time]);

  const loadMore = useCallback(async () => {
    if (next === null) return;
    const ask = asked.current;
    try {
      const page = await searchCommandHistory(api, filter.current, next);
      if (ask !== asked.current) return;
      setEntries((shown) => {
        const seen = new Set(shown.map(keyOf));
        return [...shown, ...page.entries.filter((e) => !seen.has(keyOf(e)))];
      });
      setNext(page.next);
    } catch {
      if (ask === asked.current) setStatus("failed");
    }
  }, [api, next]);

  const first = useRef(true);
  useEffect(() => {
    if (!enabled) {
      asked.current++;
      setEntries([]);
      setTotal(0);
      setNext(null);
      return;
    }
    // Not a search per key.
    const timer = setTimeout(() => void load(), first.current ? 0 : 200);
    first.current = false;
    const stop = subscribeCommandHistory(() => void load());
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [load, enabled]);

  return {
    entries,
    total,
    hasMore: next !== null,
    status,
    loadMore,
    filter: () => filter.current,
  };
}
