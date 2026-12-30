import { useEffect, type RefObject } from "react";
import type { TouchGestureGate } from "./guacamole-pointer.ts";
import {
  classifyTwoFingerMove,
  nextPinchZoom,
  scrollAfterPan,
  displayOffsetInContainer,
  scrollAfterZoom,
  touchDistance,
  touchMidpoint,
} from "./guacamole-touch-gestures.ts";

/** How far two fingers move for one step of the remote's scroll wheel. */
const SCROLL_STEP_PX = 30;

/** RDP sends its own touches, and Telnet is text. */
const PINCH_PROTOCOLS = new Set(["vnc", "ard", "rustdesk"]);

export interface PinchZoomRefs {
  containerRef: RefObject<HTMLDivElement | null>;
  displayElementRef: RefObject<HTMLElement | null>;
  scaleRef: RefObject<number>;
  zoomRef: RefObject<number>;
  touchGateRef: RefObject<TouchGestureGate | null>;
}

/**
 * Two fingers pinch to zoom and pan a VNC, ARD or RustDesk display. With
 * nothing to pan, they scroll the remote desktop.
 */
export function usePinchZoom(
  refs: PinchZoomRefs,
  protocol: string | undefined,
  isReady: boolean,
  applyZoom: (zoom: number) => number,
  /** One wheel step (-1 up, 1 down) at a point of the page. */
  scrollRemote: (step: -1 | 1, at: { x: number; y: number }) => void,
): void {
  const { containerRef, displayElementRef, scaleRef, zoomRef, touchGateRef } =
    refs;
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !isReady || !PINCH_PROTOCOLS.has(protocol ?? "")) return;

    type Gesture = {
      startDistance: number;
      startZoom: number;
      startScale: number;
      startScrollLeft: number;
      startScrollTop: number;
      startMid: { x: number; y: number };
      startOffset: { x: number; y: number };
      lastMid: { x: number; y: number };
      /** Movement not yet turned into wheel steps. */
      swipe: number;
      kind: "undecided" | "pinch" | "pan";
    };
    let gesture: Gesture | null = null;
    let claimed = false;

    // event.touches also lists fingers resting outside the display (e.g. on
    // the toolbar), whose touchend never reaches the container: only count
    // the touches that started inside it.
    const ownTouches = (list: TouchList): Touch[] => {
      const own: Touch[] = [];
      for (let i = 0; i < list.length; i++) {
        const target = list[i].target;
        if (target instanceof Node && container.contains(target)) {
          own.push(list[i]);
        }
      }
      return own;
    };
    const pair = (touches: Touch[]) => {
      if (touches.length !== 2) return null;
      return {
        a: { x: touches[0].clientX, y: touches[0].clientY },
        b: { x: touches[1].clientX, y: touches[1].clientY },
      };
    };
    const relative = (point: { x: number; y: number }, rect: DOMRect) => ({
      x: point.x - rect.left,
      y: point.y - rect.top,
    });
    // The displayRef wrapper is min-w/h-full, so it sits at the scroll origin.
    // The Guacamole element inside it is flex-centered while smaller than the
    // container; pinch math has to use that offset, measured after applyZoom
    // because a resize can change whether the display is still centered.
    const measureOffset = () => {
      const display = displayElementRef.current;
      if (!display) return { x: 0, y: 0 };
      return displayOffsetInContainer({
        containerRect: container.getBoundingClientRect(),
        displayRect: display.getBoundingClientRect(),
        scrollLeft: container.scrollLeft,
        scrollTop: container.scrollTop,
      });
    };

    const beginGesture = (touches: {
      a: { x: number; y: number };
      b: { x: number; y: number };
    }): Gesture => {
      const mid = touchMidpoint(touches.a, touches.b);
      const rect = container.getBoundingClientRect();
      return {
        startDistance: touchDistance(touches.a, touches.b),
        startZoom: zoomRef.current,
        startScale: scaleRef.current,
        startScrollLeft: container.scrollLeft,
        startScrollTop: container.scrollTop,
        startMid: relative(mid, rect),
        startOffset: measureOffset(),
        lastMid: mid,
        swipe: 0,
        kind: "undecided",
      };
    };
    // The emulators still track the first finger and would turn it into a
    // click or long-press right click. Rather than spoil their internal state
    // with synthetic touches (which the touchpad would read as a two-finger
    // tap), the pointer gate drops their output until a fresh touch starts.
    const claim = () => {
      if (!claimed) {
        document.addEventListener("touchend", onDocumentTouchEnd, {
          capture: true,
          passive: true,
        });
        document.addEventListener("touchcancel", onDocumentTouchEnd, {
          capture: true,
          passive: true,
        });
      }
      claimed = true;
      touchGateRef.current?.beginMultiTouch();
    };
    const removeDocumentListeners = () => {
      document.removeEventListener("touchend", onDocumentTouchEnd, true);
      document.removeEventListener("touchcancel", onDocumentTouchEnd, true);
    };
    // Idempotent: the container and document paths may both see one event.
    const finalize = () => {
      if (!claimed) return;
      gesture = null;
      claimed = false;
      removeDocumentListeners();
      touchGateRef.current?.allTouchesEnded();
    };
    // Defence in depth: a claimed gesture's last finger may lift outside the
    // container, where the container never hears about it.
    const onDocumentTouchEnd = (event: TouchEvent) => {
      // Inside the container, onTouchEnd handles it (and must run first).
      if (event.target instanceof Node && container.contains(event.target)) {
        return;
      }
      if (ownTouches(event.touches).length === 0) finalize();
    };

    const onTouchStart = (event: TouchEvent) => {
      const touches = pair(ownTouches(event.touches));
      if (touches) {
        // Take the two-finger sequence so the emulator never sees a 2-finger
        // start.
        event.preventDefault();
        event.stopPropagation();
        gesture = beginGesture(touches);
        claim();
        return;
      }
      if (claimed) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      gesture = null;
    };
    const swipe = (current: Gesture, mid: { x: number; y: number }) => {
      current.swipe += mid.y - current.lastMid.y;
      while (Math.abs(current.swipe) >= SCROLL_STEP_PX) {
        const step = current.swipe > 0 ? -1 : 1;
        scrollRemote(step, mid);
        current.swipe += step * SCROLL_STEP_PX;
      }
    };
    const onTouchMove = (event: TouchEvent) => {
      const touches = pair(ownTouches(event.touches));
      if (!touches) {
        if (claimed) {
          event.preventDefault();
          event.stopPropagation();
        }
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (!gesture) {
        gesture = beginGesture(touches);
        claim();
      }
      const mid = touchMidpoint(touches.a, touches.b);
      const to = relative(mid, container.getBoundingClientRect());
      const distance = touchDistance(touches.a, touches.b);
      const kind = classifyTwoFingerMove({
        startDistance: gesture.startDistance,
        currentDistance: distance,
        current: gesture.kind,
        midpointDelta: Math.hypot(
          to.x - gesture.startMid.x,
          to.y - gesture.startMid.y,
        ),
      });
      if (kind === "undecided") {
        gesture.lastMid = mid;
        return;
      }
      if (kind === "pinch" && gesture.kind === "pan") {
        // The pan already scrolled; zoom around what is under the fingers now.
        gesture.startScrollLeft = container.scrollLeft;
        gesture.startScrollTop = container.scrollTop;
        gesture.startMid = to;
        gesture.startOffset = measureOffset();
        gesture.startScale = scaleRef.current;
        gesture.startZoom = zoomRef.current;
        gesture.startDistance = distance;
      }
      gesture.kind = kind;
      if (kind === "pinch") {
        const newZoom = nextPinchZoom(
          gesture.startZoom,
          gesture.startDistance,
          distance,
        );
        applyZoom(newZoom);
        const after = measureOffset();
        const next = scrollAfterZoom({
          scrollLeft: gesture.startScrollLeft,
          scrollTop: gesture.startScrollTop,
          fromX: gesture.startMid.x,
          fromY: gesture.startMid.y,
          pointX: to.x,
          pointY: to.y,
          oldScale: gesture.startScale,
          newScale: scaleRef.current,
          fromOffsetX: gesture.startOffset.x,
          fromOffsetY: gesture.startOffset.y,
          toOffsetX: after.x,
          toOffsetY: after.y,
        });
        container.scrollLeft = next.scrollLeft;
        container.scrollTop = next.scrollTop;
      } else if (
        container.scrollWidth <= container.clientWidth &&
        container.scrollHeight <= container.clientHeight
      ) {
        swipe(gesture, mid);
      } else {
        const next = scrollAfterPan({
          scrollLeft: container.scrollLeft,
          scrollTop: container.scrollTop,
          dx: mid.x - gesture.lastMid.x,
          dy: mid.y - gesture.lastMid.y,
        });
        container.scrollLeft = next.scrollLeft;
        container.scrollTop = next.scrollTop;
      }
      gesture.lastMid = mid;
    };
    const onTouchEnd = (event: TouchEvent) => {
      const own = ownTouches(event.touches);
      const remaining = pair(own);
      if (claimed) {
        if (own.length > 0) {
          event.preventDefault();
          event.stopPropagation();
          // Lifting a third finger leaves two: restart so the view does not jump.
          if (remaining) gesture = beginGesture(remaining);
          return;
        }
        // Last finger up: let the emulator see the end so it can leave the
        // original 1-finger gesture (the gate drops whatever it emits), but
        // cancel the browser's compatibility mouse events.
        event.preventDefault();
        finalize();
        return;
      }
      gesture = remaining ? beginGesture(remaining) : null;
    };

    container.addEventListener("touchstart", onTouchStart, {
      passive: false,
      capture: true,
    });
    container.addEventListener("touchmove", onTouchMove, {
      passive: false,
      capture: true,
    });
    container.addEventListener("touchend", onTouchEnd, {
      passive: false,
      capture: true,
    });
    container.addEventListener("touchcancel", onTouchEnd, {
      passive: false,
      capture: true,
    });
    return () => {
      container.removeEventListener("touchstart", onTouchStart, true);
      container.removeEventListener("touchmove", onTouchMove, true);
      container.removeEventListener("touchend", onTouchEnd, true);
      container.removeEventListener("touchcancel", onTouchEnd, true);
      removeDocumentListeners();
    };
  }, [
    applyZoom,
    scrollRemote,
    protocol,
    isReady,
    containerRef,
    displayElementRef,
    scaleRef,
    touchGateRef,
    zoomRef,
  ]);
}
