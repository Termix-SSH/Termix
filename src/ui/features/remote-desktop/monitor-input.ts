/** Pointer, keys and paste for the window of an extra monitor. */
import Guacamole from "guacamole-common-js";
import type { Protocol } from "./host-remote";
import { bindPasteCapture, type LocalPaste } from "./guacamole-clipboard.ts";
import {
  bindPointerInput,
  createTouchGestureGate,
} from "./guacamole-pointer.ts";
import {
  isToggleKey,
  remoteKeysym,
  systemKeyLock,
  watchRightAlt,
  type KeyboardLock,
} from "./guacamole-meta-key.ts";
import type { GuacamoleTouchMode } from "./guacamole-display-types.ts";

export interface MonitorInput {
  client: Guacamole.Client;
  protocol: Protocol | undefined;
  touchMode?: GuacamoleTouchMode | null;
  onPointer: (state: Guacamole.Mouse.State) => void;
  onPaste: (
    paste: LocalPaste,
    pressed: Record<number, boolean>,
    useInsert?: boolean,
  ) => void;
  noteEdge: (event: MouseEvent) => void;
}

/**
 * Keeps mouse events coming while a button is down and the pointer is past
 * the edge of the element, so a drag can go on in the next window.
 */
export function holdPointer(
  element: HTMLElement,
  active: () => boolean,
  noteEdge: (event: MouseEvent) => void,
): () => void {
  let held: number | null = null;
  const onDown = (event: PointerEvent) => {
    if (event.pointerType !== "mouse" || !active()) return;
    try {
      element.setPointerCapture(event.pointerId);
      held = event.pointerId;
    } catch {
      // The button is up again already.
    }
  };
  // Firefox reports leaving the window during a drag too, and Guacamole lets
  // go of the buttons then.
  const onOut = (event: MouseEvent) => {
    if (held !== null && element.hasPointerCapture(held)) {
      event.stopImmediatePropagation();
    }
  };
  element.addEventListener("pointerdown", onDown);
  element.addEventListener("mouseout", onOut, true);
  element.addEventListener("mousemove", noteEdge, true);
  return () => {
    element.removeEventListener("pointerdown", onDown);
    element.removeEventListener("mouseout", onOut, true);
    element.removeEventListener("mousemove", noteEdge, true);
  };
}

export function bindMonitorInput(
  element: HTMLElement,
  input: MonitorInput,
): () => void {
  const { client, protocol } = input;
  const view = element.ownerDocument.defaultView!;
  element.tabIndex = 0;
  const unhold = holdPointer(element, () => true, input.noteEdge);
  const unbindPointer = bindPointerInput(
    element,
    input.touchMode,
    (state) => {
      if (element.ownerDocument.activeElement !== element) {
        element.focus({ preventScroll: true });
      }
      input.onPointer(state);
    },
    createTouchGestureGate(),
  );

  const keyboard = new Guacamole.Keyboard(element);
  const press = (keysym: number) => {
    client.sendKeyEvent(1, remoteKeysym(protocol, keysym, true));
    if (isToggleKey(keysym)) client.sendKeyEvent(0, keysym);
  };
  keyboard.onkeydown = press;
  keyboard.onkeyup = (keysym) =>
    client.sendKeyEvent(0, remoteKeysym(protocol, keysym, false));
  const unwatchAlt = watchRightAlt(element, press);
  const catcher = bindPasteCapture(
    element,
    () => true,
    (paste, useInsert) => input.onPaste(paste, keyboard.pressed, useInsert),
  );
  element.after(catcher.element);

  const systemKeys = systemKeyLock(
    (view.navigator as Navigator & { keyboard?: KeyboardLock }).keyboard,
  );
  const onFocus = () => {
    systemKeys(true);
    if (element.ownerDocument.activeElement !== catcher.element) {
      element.focus({ preventScroll: true });
    }
  };
  const onBlur = () => {
    systemKeys(false);
    keyboard.reset();
  };
  // A paste moves the focus for a moment, and the key up with it.
  const release = () => keyboard.reset();
  element.addEventListener("blur", release);
  view.addEventListener("focus", onFocus);
  view.addEventListener("blur", onBlur);
  onFocus();

  return () => {
    keyboard.reset();
    keyboard.onkeydown = null;
    keyboard.onkeyup = null;
    systemKeys(false);
    unwatchAlt();
    unbindPointer();
    unhold();
    catcher.element.remove();
    element.removeEventListener("blur", release);
    view.removeEventListener("focus", onFocus);
    view.removeEventListener("blur", onBlur);
  };
}
