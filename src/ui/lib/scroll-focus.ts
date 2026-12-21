import * as React from "react";

/**
 * Makes a scroll box a tab stop only while its content overflows, so
 * keyboard users can scroll it without every box adding a stop.
 */
export function useFocusableWhileScrolling(
  ref: React.RefObject<HTMLElement | null>,
  enabled = true,
): void {
  React.useLayoutEffect(() => {
    const box = ref.current;
    if (!box || !enabled) return;
    const update = () => {
      const scrolls =
        box.scrollHeight > box.clientHeight + 1 ||
        box.scrollWidth > box.clientWidth + 1;
      if (scrolls) box.tabIndex = 0;
      else box.removeAttribute("tabindex");
    };
    const resize =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    const watch = () => {
      resize?.disconnect();
      resize?.observe(box);
      for (const child of box.children) resize?.observe(child);
      update();
    };
    watch();
    const mutations = new MutationObserver(watch);
    mutations.observe(box, { childList: true });
    return () => {
      resize?.disconnect();
      mutations.disconnect();
      box.removeAttribute("tabindex");
    };
  }, [ref, enabled]);
}
