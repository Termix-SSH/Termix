import type { Terminal } from "@xterm/xterm";

/** Hold a row to select it. Drag from the held cell to select a range. */
export function installTouchSelection(
  element: HTMLElement,
  term: Terminal,
  openMenu: (at: { x: number; y: number }) => void,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let anchor: number | undefined;
  let start: { x: number; y: number } | undefined;
  function cell(x: number, y: number) {
    const rect = term.element
      ?.querySelector(".xterm-screen")
      ?.getBoundingClientRect();
    if (!rect?.width || !rect.height) return;
    const col = Math.min(
      term.cols - 1,
      Math.max(0, Math.floor(((x - rect.left) / rect.width) * term.cols)),
    );
    const row = Math.min(
      term.rows - 1,
      Math.max(0, Math.floor(((y - rect.top) / rect.height) * term.rows)),
    );
    return (term.buffer.active.viewportY + row) * term.cols + col;
  }
  function cancel() {
    clearTimeout(timer);
    anchor = undefined;
    start = undefined;
  }
  function down(e: TouchEvent) {
    cancel();
    if (e.touches.length !== 1) return;
    const { clientX: x, clientY: y } = e.touches[0];
    start = { x, y };
    timer = setTimeout(() => {
      anchor = cell(x, y);
      if (anchor !== undefined) {
        const row = Math.floor(anchor / term.cols);
        term.selectLines(row, row);
      }
    }, 500);
  }
  function move(e: TouchEvent) {
    if (!start || e.touches.length !== 1) return;
    const { clientX: x, clientY: y } = e.touches[0];
    if (anchor === undefined) {
      if (Math.hypot(x - start.x, y - start.y) > 8) cancel();
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    const end = cell(x, y);
    if (end === undefined) return;
    const first = Math.min(anchor, end);
    term.select(
      first % term.cols,
      Math.floor(first / term.cols),
      Math.abs(end - anchor) + 1,
    );
  }
  function up(e: TouchEvent) {
    if (anchor !== undefined && term.hasSelection()) {
      e.preventDefault();
      const finger = e.changedTouches[0];
      openMenu({ x: finger.clientX, y: finger.clientY });
    }
    cancel();
  }
  function context(e: MouseEvent) {
    if (!start) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }
  element.addEventListener("touchstart", down, true);
  element.addEventListener("touchmove", move, {
    capture: true,
    passive: false,
  });
  element.addEventListener("touchend", up, { capture: true, passive: false });
  element.addEventListener("touchcancel", cancel, true);
  element.addEventListener("contextmenu", context, true);
  return () => {
    cancel();
    element.removeEventListener("touchstart", down, true);
    element.removeEventListener("touchmove", move, true);
    element.removeEventListener("touchend", up, true);
    element.removeEventListener("touchcancel", cancel, true);
    element.removeEventListener("contextmenu", context, true);
  };
}
