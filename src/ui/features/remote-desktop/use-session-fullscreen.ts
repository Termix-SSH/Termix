import { useCallback, useEffect, useState, type RefObject } from "react";

/**
 * Full screen for one session pane. The bar hides while it is on and comes
 * back while the pointer is at the top edge or on the bar.
 */
export function useSessionFullscreen(rootRef: RefObject<HTMLElement | null>) {
  const [fullscreen, setFullscreen] = useState(false);
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    const sync = () => {
      const on =
        !!rootRef.current && document.fullscreenElement === rootRef.current;
      setFullscreen(on);
      setRevealed(false);
    };
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, [rootRef]);

  const toggle = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    if (document.fullscreenElement === root) {
      void document.exitFullscreen().catch(() => {});
    } else {
      void root.requestFullscreen?.().catch(() => {});
    }
  }, [rootRef]);

  return { fullscreen, revealed, setRevealed, toggle };
}
