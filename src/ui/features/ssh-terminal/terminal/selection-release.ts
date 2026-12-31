/**
 * Calls back when a mouse press that began in the terminal ends, also when the
 * button is let go outside it. Returns the undo.
 */
export function onSelectionRelease(
  element: HTMLElement,
  release: (event: MouseEvent) => void,
): () => void {
  const doc = element.ownerDocument;
  let pressed = false;
  const down = (event: MouseEvent) => {
    if (event.button === 0) pressed = true;
  };
  const up = (event: MouseEvent) => {
    const inside = element.contains(event.target as Node | null);
    if (inside || (pressed && event.button === 0)) release(event);
    if (event.button === 0) pressed = false;
  };
  element.addEventListener("mousedown", down, true);
  doc.addEventListener("mouseup", up, true);
  return () => {
    element.removeEventListener("mousedown", down, true);
    doc.removeEventListener("mouseup", up, true);
  };
}
