import { useEffect, type KeyboardEvent, type RefObject } from "react";

const STOPS =
  "a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex='-1'])";

/** Someone typing elsewhere, or in a dialog, keeps the focus. */
function busyElsewhere(box: HTMLElement): boolean {
  const active = document.activeElement;
  if (!active || active === document.body) return false;
  if (box.closest("[data-surface]")?.contains(active)) return false;
  return !!active.closest(
    "input, textarea, select, [contenteditable=true], [role=dialog], [role=menu]",
  );
}

/**
 * A question takes the focus when it opens and hands it back when it goes, so
 * a keyboard or a screen reader lands on it. The box itself gets it, not a
 * button: an Enter meant for something else must not answer.
 */
export function usePromptFocus(
  ref: RefObject<HTMLElement | null>,
  open: boolean,
) {
  useEffect(() => {
    const box = ref.current;
    if (!open || !box) return;
    const before = document.activeElement as HTMLElement | null;
    if (!box.contains(before) && !busyElsewhere(box))
      box.focus({ preventScroll: true });
    return () => {
      const lost =
        !document.activeElement ||
        document.activeElement === document.body ||
        box.contains(document.activeElement);
      if (lost && before && !box.contains(before) && before.isConnected)
        before.focus({ preventScroll: true });
    };
  }, [ref, open]);
}

/** Tab stays inside the question, since what is under it is covered. */
export function keepTabInside(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== "Tab" || event.ctrlKey || event.altKey) return;
  const stops = [
    ...event.currentTarget.querySelectorAll<HTMLElement>(STOPS),
  ].filter((el) => el.checkVisibility?.() ?? true);
  if (!stops.length) return;
  const edge = event.shiftKey ? stops[0] : stops[stops.length - 1];
  const at = document.activeElement;
  if (at !== edge && !(event.shiftKey && at === event.currentTarget)) return;
  event.preventDefault();
  (event.shiftKey ? stops[stops.length - 1] : stops[0]).focus();
}
