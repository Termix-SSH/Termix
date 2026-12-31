import { useEffect, type RefObject } from "react";

/**
 * Holds the keyboard and screen readers inside a box that covers the page:
 * everything beside it, up to the body, goes inert while it shows. Menus and
 * dialogs opened from it later are added to the body after, so they work.
 * Toasts stay reachable.
 */
export function useInertOutside(
  ref: RefObject<HTMLElement | null>,
  active = true,
): void {
  useEffect(() => {
    if (!active) return;
    const changed: Element[] = [];
    let box: Element | null = ref.current;
    while (box && box !== document.body) {
      for (const beside of box.parentElement?.children ?? []) {
        if (
          beside === box ||
          beside.hasAttribute("inert") ||
          beside.matches("script, style, [data-sonner-toaster], [aria-live]") ||
          beside.querySelector("[data-sonner-toaster]")
        )
          continue;
        beside.setAttribute("inert", "");
        changed.push(beside);
      }
      box = box.parentElement;
    }
    return () => changed.forEach((other) => other.removeAttribute("inert"));
  }, [ref, active]);
}
