import { useEffect, useState } from "react";
import {
  getHostUsage,
  getSmartFolders,
  recordHostOsOnServer,
  type HostUsage,
} from "@/api/smart-folders-api";
import { onNewHostOs } from "@/hosts/host-os";
import { hostsChanged, smartFoldersChanged } from "@/lib/change-events";
import { SYNC_CHANGED_EVENT } from "@/lib/sync-events";
import type { SmartFolder } from "@/types/smart-folders";

// For the OS rule of smart folders, also on other devices.
onNewHostOs((hostId, os) => {
  void recordHostOsOnServer(Number(hostId), os).catch(() => {});
});

/** Sent when a tab for a host opens, so "last used" rules follow at once. */
export const HOST_USED_EVENT = "termix:host-used";

/** The user's smart folders, reloaded when they or a synced copy change. */
export function useSmartFolders(): SmartFolder[] {
  const [folders, setFolders] = useState<SmartFolder[]>([]);
  useEffect(() => {
    let cancelled = false;
    const load = () => {
      getSmartFolders()
        .then((list) => {
          if (!cancelled) setFolders(Array.isArray(list) ? list : []);
        })
        .catch(() => {});
    };
    load();
    const leave = [
      smartFoldersChanged.subscribe(load),
      hostsChanged.subscribe(load),
    ];
    window.addEventListener(SYNC_CHANGED_EVENT, load);
    return () => {
      cancelled = true;
      leave.forEach((off) => off());
      window.removeEventListener(SYNC_CHANGED_EVENT, load);
    };
  }, []);
  return folders;
}

/**
 * Last used times and OS names, by host id. Loaded only while a folder has a
 * rule on them.
 */
export function useHostUsage(needed: boolean): Map<string, HostUsage> {
  const [usage, setUsage] = useState(() => new Map<string, HostUsage>());
  useEffect(() => {
    if (!needed) return;
    let cancelled = false;
    const load = () => {
      if (document.visibilityState === "hidden") return;
      getHostUsage()
        .then((list) => {
          if (cancelled || !Array.isArray(list)) return;
          setUsage(new Map(list.map((row) => [String(row.hostId), row])));
        })
        .catch(() => {});
    };
    const used = (event: Event) => {
      const id = String(
        (event as CustomEvent<{ hostId: string }>).detail.hostId,
      );
      setUsage((prev) =>
        new Map(prev).set(id, {
          os: prev.get(id)?.os ?? null,
          hostId: Number(id),
          lastUsedAt: new Date().toISOString(),
        }),
      );
    };
    load();
    const leave = hostsChanged.subscribe(load);
    document.addEventListener("visibilitychange", load);
    window.addEventListener(HOST_USED_EVENT, used);
    return () => {
      cancelled = true;
      leave();
      document.removeEventListener("visibilitychange", load);
      window.removeEventListener(HOST_USED_EVENT, used);
    };
  }, [needed]);
  return usage;
}
