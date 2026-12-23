import { useSyncExternalStore } from "react";
import { createListeners } from "@/lib/listeners";
import type { Host } from "@/types/ui-types";

/** What to share: one host, or a folder by its path. */
export type ShareRequest = { host: Host } | { folder: string };

/** The list, a new source of a type, or one saved source. */
export type SourcesRequest =
  | { view: "list" }
  | { view: "add"; type: string; config?: Record<string, unknown> }
  | { view: "edit"; sourceId: number };

/**
 * One view of the Hosts page that something else asked for. A caller outside
 * the page also brings up the Hosts tab.
 */
function createPageRequest<T>() {
  let current: T | null = null;
  const listeners = createListeners();
  const set = (next: T | null) => {
    current = next;
    listeners.emit();
  };
  return {
    request: (next: T) => set(next),
    clear: () => set(null),
    useRequest: () => useSyncExternalStore(listeners.subscribe, () => current),
  };
}

const share = createPageRequest<ShareRequest>();
export const requestShare = share.request;
export const clearShareRequest = share.clear;
export const useShareRequest = share.useRequest;

const sources = createPageRequest<SourcesRequest>();
export const requestSources = sources.request;
export const clearSourcesRequest = sources.clear;
export const useSourcesRequest = sources.useRequest;

const bulk = createPageRequest<{ hostIds: string[] }>();
export const requestBulkEdit = bulk.request;
export const clearBulkEditRequest = bulk.clear;
export const useBulkEditRequest = bulk.useRequest;

const scan = createPageRequest<true>();
export const requestScan = () => scan.request(true);
export const clearScanRequest = scan.clear;
export const useScanRequest = scan.useRequest;
