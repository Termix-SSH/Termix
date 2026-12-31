import { useEffect } from "react";
import { invokeAction } from "@/app-api";
import type { HostDiskInfo } from "./disk-info";
import type { useFilesState } from "./useFilesState";

/** How full the host's disks are, read again after every refresh. */
export function useHostDiskInfo(
  stateActions: ReturnType<typeof useFilesState>,
) {
  const { currentHost, lastRefreshTime, setDiskInfo } = stateActions;

  useEffect(() => {
    let cancelled = false;
    setDiskInfo(null);
    if (currentHost?.id) {
      // Undefined while the host-metrics plugin is off: no disk bar then.
      invokeAction("host-metrics.disk", currentHost.id) // plugin-id-ok: disk usage action from Host Metrics
        .then((result) => {
          if (cancelled) return;
          const disk = result as HostDiskInfo | null | undefined;
          if (disk?.percent != null && disk.usedHuman && disk.totalHuman) {
            setDiskInfo({
              usedHuman: disk.usedHuman,
              totalHuman: disk.totalHuman,
              percent: disk.percent,
              mount: disk.mount ?? null,
              filesystems: disk.filesystems ?? [],
            });
          }
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [currentHost?.id, lastRefreshTime, setDiskInfo]);
}
