import { useCallback, useEffect, useMemo, useState } from "react";
import { usePluginApi } from "@/app-api";
import type { AlertItem, Severity } from "../../../types/alerts/types.js";
import { createAlertsApi } from "./api";
import { useAlertsVersion, type AlertsStore } from "./store";

export interface AlertFilters {
  unreadOnly: boolean;
  severity: Severity | "";
  source: string;
}

/**
 * One page of alerts that reloads when a new one arrives, with the read
 * and delete calls that keep the unread count in step.
 */
export function useAlertItems(
  store: AlertsStore,
  filters: AlertFilters,
  pageSize: number,
) {
  const client = usePluginApi();
  const api = useMemo(() => createAlertsApi(client), [client]);
  const version = useAlertsVersion(store);
  const [items, setItems] = useState<AlertItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const { unreadOnly, severity, source } = filters;

  const query = useCallback(
    (before?: number) =>
      api.items({
        unread: unreadOnly,
        severity: severity || undefined,
        source: source || undefined,
        limit: pageSize,
        before,
      }),
    [api, pageSize, severity, source, unreadOnly],
  );

  const load = useCallback(async () => {
    try {
      const result = await query();
      setItems(result.items);
      setHasMore(result.items.length === pageSize);
      setError(null);
      store.setUnread(result.unread);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setLoading(false);
    }
  }, [pageSize, query, store]);

  useEffect(() => {
    void load();
  }, [load, version]);

  const loadMore = async () => {
    const last = items[items.length - 1];
    if (!last) return;
    const result = await query(last.id);
    setItems((current) => [...current, ...result.items]);
    setHasMore(result.items.length === pageSize);
  };

  const setRead = async (ids: number[] | "all", read: boolean) => {
    const { count } = await api.setRead(ids, read);
    store.setUnread(count);
    const now = new Date().toISOString();
    setItems((current) =>
      current
        .map((item) =>
          ids === "all" || ids.includes(item.id)
            ? { ...item, readAt: read ? (item.readAt ?? now) : null }
            : item,
        )
        .filter((item) => !unreadOnly || !item.readAt),
    );
  };

  const remove = async (item: AlertItem) => {
    await api.remove(item.id);
    setItems((current) => current.filter((entry) => entry.id !== item.id));
    store.setUnread((await api.unread()).count);
  };

  const clearRead = async () => {
    const { removed } = await api.clear(true);
    await load();
    return removed;
  };

  return {
    api,
    items,
    loading,
    error,
    hasMore,
    version,
    reload: load,
    loadMore,
    setRead,
    remove,
    clearRead,
  };
}
