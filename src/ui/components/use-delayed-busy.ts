import { useState, useEffect } from "react";

/** No spinner for things that finish faster than this, so they don't flash. */
export const BUSY_DELAY_MS = 300;

/** True once `busy` has stayed on for BUSY_DELAY_MS. */
export function useDelayedBusy(busy: boolean, delay = BUSY_DELAY_MS): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!busy) {
      setShown(false);
      return;
    }
    const timer = setTimeout(() => setShown(true), delay);
    return () => clearTimeout(timer);
  }, [busy, delay]);
  return busy && shown;
}
