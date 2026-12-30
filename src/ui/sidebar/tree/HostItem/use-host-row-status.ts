import { useEffect, useRef, useState } from "react";
import { useHostStatus, useServerStatusMeta } from "@/lib/server-status";
import type { Host } from "@/types/ui-types";
import { statusCheckEnabled } from "./host-row-format";

/** Online state of one host, and a short lock while it just came online. */
export function useHostRowStatus(host: Host) {
  const checksOff = useServerStatusMeta().statusChecksOff;
  const checksOn = statusCheckEnabled(host) && !checksOff;
  // Per-host subscription, so a poll only re-renders rows that flipped.
  const availability = useHostStatus(Number(host.id), checksOn) ?? "offline";
  const previous = useRef(availability);
  const [locking, setLocking] = useState(false);

  useEffect(() => {
    const justCameOnline =
      previous.current !== "online" && availability === "online";
    previous.current = availability;
    if (!justCameOnline) return;

    setLocking(true);
    const timeout = window.setTimeout(() => setLocking(false), 400);
    return () => window.clearTimeout(timeout);
  }, [availability]);

  return { availability, checksOn, checksOff, locking };
}
