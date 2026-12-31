import Guacamole from "guacamole-common-js";
import { watchRightAlt } from "./guacamole-meta-key.ts";
import {
  bindPointerInput,
  createTouchGestureGate,
  type TouchGestureGate,
} from "./guacamole-pointer.ts";
import { holdPointer } from "./monitor-input.ts";
import type { MonitorWindows } from "./monitor-windows.ts";
import type { GuacamoleTouchMode } from "./guacamole-display-types.ts";

/**
 * Sends pointer states to the session, moving each from the window it was in
 * to its spot on the whole picture.
 */
export function pointerSender(
  client: Guacamole.Client,
  monitors: MonitorWindows | undefined,
) {
  const send = (
    from: number | "main",
    state: Guacamole.Mouse.State,
    point: { x: number; y: number },
  ) => {
    const { x, y } = monitors?.locate(from, point) ?? point;
    client.sendMouseState(
      new Guacamole.Mouse.State(
        Math.round(x),
        Math.round(y),
        state.left,
        state.middle,
        state.right,
        state.up,
        state.down,
      ),
    );
  };
  /** From a spot on a monitor's window to one on the whole picture. */
  const sendFromMonitor = (
    element: HTMLElement,
    id: number,
    state: Guacamole.Mouse.State,
  ) => {
    const region = monitors?.region(id);
    if (!region || element.clientWidth === 0) return;
    const scale = element.clientWidth / region.width;
    send(id, state, {
      x: region.x + state.x / scale,
      y: region.y + state.y / scale,
    });
  };
  return { send, sendFromMonitor };
}

interface DisplayInputOptions {
  element: HTMLElement;
  touchMode: GuacamoleTouchMode | null | undefined;
  monitors: MonitorWindows | undefined;
  sendMouseState: (state: Guacamole.Mouse.State) => void;
  /** The keyboard has focus, or lost it. */
  onFocusChange: (focused: boolean) => void;
}

export interface DisplayInput {
  keyboard: Guacamole.Keyboard;
  touchGate: TouchGestureGate;
  unbindPointer: () => void;
  unwatchAlt: () => void;
}

/** The pointer and keyboard of one session's picture. */
export function bindDisplayInput({
  element,
  touchMode,
  monitors,
  sendMouseState,
  onFocusChange,
}: DisplayInputOptions): DisplayInput {
  const touchGate = createTouchGestureGate();
  const unbindPointer = bindPointerInput(
    element,
    touchMode,
    sendMouseState,
    touchGate,
  );
  const unhold =
    monitors &&
    holdPointer(
      element,
      () => monitors.region("main") !== null,
      monitors.noteEdge,
    );

  // Listens before the Guacamole keyboard, so it can keep a key from it.
  const unwatchAlt = watchRightAlt(element, (keysym) => {
    keyboard.onkeydown?.(keysym);
  });
  const keyboard = new Guacamole.Keyboard(element);

  // A real press on the display always takes focus, even from the soft
  // keyboard (closing it); sendMouseState only refocuses when the soft
  // keyboard is not focused. The emulators preventDefault touchstart, which
  // also blocks the native focus, so focus explicitly. Capture phase, so
  // this runs before the emulators.
  const focusFromPress = () => {
    element.focus({ preventScroll: true });
    onFocusChange(true);
  };
  element.addEventListener("focus", () => onFocusChange(true));
  element.addEventListener("blur", () => onFocusChange(false));
  element.addEventListener("mousedown", focusFromPress, true);
  element.addEventListener("touchstart", focusFromPress, {
    capture: true,
    passive: true,
  });

  return {
    keyboard,
    touchGate,
    unbindPointer: () => {
      unbindPointer();
      unhold?.();
    },
    unwatchAlt,
  };
}
