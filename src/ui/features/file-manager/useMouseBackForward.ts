import { useEffect, type RefObject } from "react";

/** The mouse's back and forward buttons move through this view's folders. */
export function useMouseBackForward(
  goBack: () => void,
  goForward: () => void,
  paneRootRef: RefObject<HTMLElement | null>,
  paneVisibleRef: RefObject<boolean>,
) {
  useEffect(() => {
    const ownsMouseNavigation = (event: MouseEvent) =>
      paneVisibleRef.current &&
      (event.button === 3 || event.button === 4) &&
      event.target instanceof Node &&
      !!paneRootRef.current?.contains(event.target);
    const handleMouseNavigation = (event: MouseEvent) => {
      if (!ownsMouseNavigation(event)) return;
      event.preventDefault();
      if (event.button === 3) goBack();
      else goForward();
    };
    const preventBrowserMouseNavigation = (event: MouseEvent) => {
      if (ownsMouseNavigation(event)) event.preventDefault();
    };

    // Capture runs before Termix's own handler, which then sees the click
    // was claimed and leaves tab back and forward alone.
    window.addEventListener("mouseup", handleMouseNavigation, true);
    window.addEventListener("auxclick", preventBrowserMouseNavigation, true);
    return () => {
      window.removeEventListener("mouseup", handleMouseNavigation, true);
      window.removeEventListener(
        "auxclick",
        preventBrowserMouseNavigation,
        true,
      );
    };
  }, [goBack, goForward, paneRootRef, paneVisibleRef]);
}
