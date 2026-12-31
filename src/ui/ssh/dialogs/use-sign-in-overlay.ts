import { useCallback, useEffect, useRef, useState } from "react";

export type SessionMessage = { type: string; [key: string]: unknown };

/** What the terminal hands a "terminal.overlay" component that signs in. */
export interface SignInOverlayProps {
  backgroundColor?: string;
  subscribe: (listener: (message: SessionMessage) => void) => () => void;
  holdConnectTimeout: (held: boolean) => void;
  fail: (message: string) => void;
  disconnect: () => void;
  send: (type: string, data?: unknown) => void;
  connectPayload: () => Record<string, unknown>;
}

/**
 * The server's five minute sign-in limit, plus a little in case its timeout
 * message never arrives.
 */
export const DIALOG_TIMEOUT_MS = 5 * 60 * 1000 + 15_000;

/**
 * The part every browser sign-in over a terminal shares: one dialog, the
 * connect timeout held while it runs, a limit on how long it stays open, and
 * cleaning up when the session connects or ends. `onMessage` gets the rest of
 * the messages and may change between renders.
 */
export function useSignInOverlay<Dialog>(
  {
    subscribe,
    holdConnectTimeout,
    disconnect,
  }: Pick<
    SignInOverlayProps,
    "subscribe" | "holdConnectTimeout" | "disconnect"
  >,
  onMessage: (message: SessionMessage) => void,
  /** The session connected or ended, so forget what was tried. */
  onSettled: () => void,
) {
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(false);
  // The terminal replays what a late overlay missed, so skip repeats.
  const seenSeq = useRef(0);
  const handlers = useRef({ onMessage, onSettled });
  handlers.current = { onMessage, onSettled };

  const clearTimer = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  const hold = useCallback(
    (next: boolean) => {
      if (held.current === next) return;
      held.current = next;
      holdConnectTimeout(next);
    },
    [holdConnectTimeout],
  );

  /** Closes the dialog and lets the connect timeout run again. */
  const close = useCallback(() => {
    clearTimer();
    setDialog(null);
    hold(false);
  }, [clearTimer, hold]);

  /** Shows the dialog and gives up when the sign-in takes too long. */
  const open = useCallback(
    (next: Dialog) => {
      setDialog(next);
      clearTimer();
      timer.current = setTimeout(() => {
        close();
        disconnect();
      }, DIALOG_TIMEOUT_MS);
    },
    [clearTimer, close, disconnect],
  );

  useEffect(() => {
    const unsubscribe = subscribe((message) => {
      if (typeof message.seq === "number") {
        if (message.seq <= seenSeq.current) return;
        seenSeq.current = message.seq;
      }
      if (message.type === "connected" || message.type === "sessionAttached") {
        handlers.current.onSettled();
        hold(false);
      } else if (message.type === "session_closed") {
        handlers.current.onSettled();
        close();
      } else {
        handlers.current.onMessage(message);
      }
    });
    return () => {
      unsubscribe();
      clearTimer();
      hold(false);
    };
  }, [subscribe, hold, close, clearTimer]);

  return { dialog, setDialog, open, close, hold, clearTimer };
}
