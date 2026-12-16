import { useCallback, useEffect, type MutableRefObject } from "react";
import type Guacamole from "guacamole-common-js";
import type { TunnelWatch } from "./tunnel-watch";
import type { GuacamoleConnectionType } from "./guacamole-display-socket.ts";
import { isToggleKey, remoteKeysym } from "./guacamole-meta-key.ts";

export interface KeyboardCaptureRefs {
  keyboardRef: MutableRefObject<Guacamole.Keyboard | null>;
  clientRef: MutableRefObject<Guacamole.Client | null>;
  displayElementRef: MutableRefObject<HTMLElement | null>;
  windowFocusedRef: MutableRefObject<boolean>;
  hasKeyboardFocusRef: MutableRefObject<boolean>;
  systemKeysRef: MutableRefObject<(on: boolean) => void>;
  sessionProtocolRef: MutableRefObject<GuacamoleConnectionType | undefined>;
  wasConnectedRef: MutableRefObject<boolean>;
  tunnelWatchRef: MutableRefObject<TunnelWatch | null>;
}

/**
 * Sends keys to the remote only while the display is visible, the window has
 * focus and the display (or the pointer over it) holds the keyboard. Returns
 * the function that rechecks this, for focus and blur on the display.
 */
export function useKeyboardCapture(
  refs: KeyboardCaptureRefs,
  isVisible: boolean,
): () => void {
  const {
    keyboardRef,
    clientRef,
    displayElementRef,
    windowFocusedRef,
    hasKeyboardFocusRef,
    systemKeysRef,
    sessionProtocolRef,
    wasConnectedRef,
    tunnelWatchRef,
  } = refs;

  const refresh = useCallback(() => {
    const keyboard = keyboardRef.current;
    const client = clientRef.current;
    const displayElement = displayElementRef.current;
    if (!keyboard) return;

    const documentVisible =
      typeof document === "undefined" || document.visibilityState === "visible";
    const displayIsFocused =
      !!displayElement &&
      typeof document !== "undefined" &&
      document.activeElement === displayElement;
    const shouldCaptureInput =
      !!client &&
      !!displayElement &&
      isVisible &&
      documentVisible &&
      windowFocusedRef.current &&
      (hasKeyboardFocusRef.current || displayIsFocused);

    systemKeysRef.current(shouldCaptureInput);
    if (!shouldCaptureInput) {
      keyboard.reset();
      keyboard.onkeydown = null;
      keyboard.onkeyup = null;
      return;
    }

    keyboard.onkeydown = (keysym: number) => {
      if (!clientRef.current) return;
      if (!isVisible || !windowFocusedRef.current) return;
      const activeDisplay = displayElementRef.current;
      const stillFocused =
        !!activeDisplay &&
        typeof document !== "undefined" &&
        document.activeElement === activeDisplay;
      if (!hasKeyboardFocusRef.current && !stillFocused) return;
      clientRef.current.sendKeyEvent(
        1,
        remoteKeysym(sessionProtocolRef.current, keysym, true),
      );
      if (isToggleKey(keysym)) clientRef.current.sendKeyEvent(0, keysym);
    };

    keyboard.onkeyup = (keysym: number) => {
      // Focus loss must still release keys already sent to the remote host.
      clientRef.current?.sendKeyEvent(
        0,
        remoteKeysym(sessionProtocolRef.current, keysym, false),
      );
    };
  }, [
    isVisible,
    keyboardRef,
    clientRef,
    displayElementRef,
    windowFocusedRef,
    hasKeyboardFocusRef,
    systemKeysRef,
    sessionProtocolRef,
  ]);

  useEffect(() => {
    if (!isVisible) hasKeyboardFocusRef.current = false;
    refresh();
  }, [isVisible, refresh, hasKeyboardFocusRef]);

  useEffect(() => {
    const onFocus = () => {
      windowFocusedRef.current = true;
      refresh();
    };
    const onBlur = () => {
      windowFocusedRef.current = false;
      hasKeyboardFocusRef.current = false;
      refresh();
    };
    const onVisibility = () => {
      windowFocusedRef.current =
        document.visibilityState === "visible" && document.hasFocus();
      if (document.visibilityState !== "visible") {
        hasKeyboardFocusRef.current = false;
      } else if (wasConnectedRef.current) {
        // The socket may have died while the tab was hidden or the screen locked.
        tunnelWatchRef.current?.checkAlive();
      }
      refresh();
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [
    refresh,
    windowFocusedRef,
    hasKeyboardFocusRef,
    wasConnectedRef,
    tunnelWatchRef,
  ]);

  return refresh;
}
