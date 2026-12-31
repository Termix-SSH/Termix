import type { TerminalBehavior } from "../../../../types/ssh-terminal/terminal-settings";

type WheelKeys = Pick<
  WheelEvent,
  "ctrlKey" | "metaKey" | "altKey" | "shiftKey"
>;

/** What a wheel event over the terminal does: zoom, fast scroll or a normal scroll. */
export function terminalWheelAction(
  ev: WheelKeys,
  cfg: Pick<TerminalBehavior, "wheelZoom" | "fastScrollModifier">,
): "zoom" | "fast" | "default" {
  if ((ev.ctrlKey || ev.metaKey) && cfg.wheelZoom !== false) return "zoom";
  const mod = cfg.fastScrollModifier;
  const modHeld =
    (mod === "alt" && ev.altKey) ||
    (mod === "ctrl" && ev.ctrlKey) ||
    (mod === "shift" && ev.shiftKey);
  return modHeld ? "fast" : "default";
}

/** Wheel events closer together than this belong to one scroll gesture. */
const WHEEL_GESTURE_GAP_MS = 250;

/**
 * Ctrl or Cmd counts for a wheel gesture only when it was held as the
 * gesture began. A touchpad keeps sending wheel events for a while after
 * the fingers lift, and pressing Ctrl then must not turn that tail into a
 * zoom.
 */
export function createWheelGesture(gapMs = WHEEL_GESTURE_GAP_MS) {
  let lastAt = -Infinity;
  let ctrlAtStart = false;
  let metaAtStart = false;
  return (ev: WheelKeys, now = Date.now()): WheelKeys => {
    if (now - lastAt > gapMs) {
      ctrlAtStart = ev.ctrlKey;
      metaAtStart = ev.metaKey;
    }
    lastAt = now;
    // WheelEvent keys are prototype getters, so copy them by name.
    return {
      ctrlKey: ev.ctrlKey && ctrlAtStart,
      metaKey: ev.metaKey && metaAtStart,
      altKey: ev.altKey,
      shiftKey: ev.shiftKey,
    };
  };
}

type WheelBuffer = { type: "normal" | "alternate"; baseY: number };

/**
 * A plain wheel on a normal buffer with nothing scrolled off yet. xterm turns
 * that into an arrow key, which walks shell history, so it is dropped. The
 * alternate screen keeps the arrow keys: that is how less and vim scroll.
 * When the app has mouse reporting on, xterm sends the wheel to the app
 * instead (tmux attached on the normal screen does this), so it is kept.
 */
export function wheelHasNothingToScroll(
  buffer: WheelBuffer,
  mouseTrackingMode: string,
): boolean {
  return (
    mouseTrackingMode === "none" &&
    buffer.type === "normal" &&
    buffer.baseY === 0
  );
}

/** Pixels per scrolled line, the same step xterm uses for one wheel line. */
const PIXELS_PER_LINE = 40;

/** A wheel delta in pixels, whatever unit the browser reported it in. */
export function wheelPixels(deltaY: number, deltaMode: number): number {
  if (deltaMode === 1) return deltaY * PIXELS_PER_LINE;
  if (deltaMode === 2) return deltaY * PIXELS_PER_LINE * 20;
  return deltaY;
}

/** How many tmux lines a batch of wheel pixels scrolls. */
export function tmuxScrollLines(pixels: number): number {
  return Math.max(1, Math.round(Math.abs(pixels) / PIXELS_PER_LINE)) * 3;
}
