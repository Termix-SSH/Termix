import { useEffect, useRef } from "react";
import { runVisibleInterval } from "@/lib/visible-interval";

type Options = {
  /** Run callback once when the effect mounts (if visible). Default true. */
  runOnMount?: boolean;
};

/** runVisibleInterval for a component, always calling the latest callback. */
export function usePageVisibleInterval(
  callback: () => void,
  intervalMs: number,
  enabled = true,
  options: Options = {},
): void {
  const { runOnMount = true } = options;
  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  useEffect(() => {
    if (!enabled || intervalMs <= 0) return;
    const tick = () => callbackRef.current();
    if (runOnMount && document.visibilityState !== "hidden") tick();
    return runVisibleInterval(tick, intervalMs);
  }, [intervalMs, enabled, runOnMount]);
}
