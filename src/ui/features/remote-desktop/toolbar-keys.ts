import { useCallback, useRef, useState, type RefObject } from "react";
import type { GuacamoleDisplayHandle } from "./GuacamoleDisplay.tsx";

/**
 * Keys the bar sends. Sticky modifiers stay held until the next combo: the
 * ref is what was sent, the state redraws the buttons.
 */
export function useStickyKeys(
  displayRef: RefObject<GuacamoleDisplayHandle | null>,
) {
  const latchedRef = useRef(new Set<number>());
  const [latched, setLatched] = useState<ReadonlySet<number>>(new Set());

  const sendKey = useCallback(
    (key: number, pressed: boolean) =>
      displayRef.current?.sendKey(key, pressed),
    [displayRef],
  );

  const releaseLatched = useCallback(() => {
    for (const key of latchedRef.current) sendKey(key, false);
    latchedRef.current.clear();
    setLatched(new Set());
  }, [sendKey]);

  const sendCombo = useCallback(
    (...keys: number[]) => {
      for (const key of keys) sendKey(key, true);
      for (const key of [...keys].reverse()) sendKey(key, false);
      releaseLatched();
    },
    [sendKey, releaseLatched],
  );

  const toggleLatch = useCallback(
    (key: number) => {
      const set = latchedRef.current;
      const down = !set.has(key);
      if (down) set.add(key);
      else set.delete(key);
      sendKey(key, down);
      setLatched(new Set(set));
    },
    [sendKey],
  );

  return { latched, sendKey, sendCombo, toggleLatch, releaseLatched };
}
