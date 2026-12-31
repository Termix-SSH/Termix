import { useRef, useSyncExternalStore } from "react";
import type { TerminalSession } from "../session/terminal-session";
import type { SessionState } from "../session/session-types";

function shallowEqual(a: object, b: object): boolean {
  const ka = Object.keys(a) as (keyof typeof a)[];
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((key) => Object.is(a[key], b[key]));
}

/**
 * Reads a few values of a session's state. Re-renders only when one of them
 * changes, so a busy terminal doesn't redraw its prompts.
 */
export function useSessionState<T extends object>(
  session: TerminalSession,
  pick: (state: SessionState) => T,
): T {
  const last = useRef<T | null>(null);
  const read = () => {
    const next = pick(session.store.get());
    if (last.current && shallowEqual(last.current, next)) return last.current;
    last.current = next;
    return next;
  };
  return useSyncExternalStore(session.store.subscribe, read, read);
}
