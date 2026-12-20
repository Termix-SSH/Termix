import { useEffect, type MutableRefObject, type RefObject } from "react";
import type Guacamole from "guacamole-common-js";
import {
  getGuacamoleDisplaySize,
  isSmallChange,
} from "./guacamole-display-size.ts";

interface FollowRefs {
  containerRef: RefObject<HTMLDivElement | null>;
  clientRef: MutableRefObject<Guacamole.Client | null>;
  resizeTimeoutRef: MutableRefObject<NodeJS.Timeout | null>;
  isConnectingRef: MutableRefObject<boolean>;
  lastSentSizeRef: MutableRefObject<{ width: number; height: number } | null>;
}

/**
 * When the pane changes size: refits the picture, and asks the remote for
 * the new size when the session follows the window.
 */
export function useFollowContainer(
  refs: FollowRefs,
  options: { followsContainer: boolean; protocol?: string; dpi?: number },
  rescaleDisplay: (immediate?: boolean) => void,
): void {
  const {
    containerRef,
    clientRef,
    resizeTimeoutRef,
    isConnectingRef,
    lastSentSizeRef,
  } = refs;
  const { followsContainer, protocol, dpi } = options;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const resizeObserver = new ResizeObserver(() => {
      if (resizeTimeoutRef.current) clearTimeout(resizeTimeoutRef.current);
      resizeTimeoutRef.current = setTimeout(() => {
        const client = clientRef.current;
        if (!client || !containerRef.current) return;
        const rect = containerRef.current.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        // A size sent while guacd is still dialing a VNC server crashes
        // its VNC client. The connected handler sends the first size.
        if (followsContainer && !isConnectingRef.current) {
          const size = getGuacamoleDisplaySize(
            rect.width,
            rect.height,
            protocol,
            window.devicePixelRatio,
            dpi,
          );
          // A scrollbar coming and going changes the size by a few
          // pixels; resending it makes RDP resize again, in a loop.
          if (!isSmallChange(lastSentSizeRef.current, size)) {
            lastSentSizeRef.current = size;
            try {
              client.sendSize(size.width, size.height);
            } catch {
              // The tunnel closed; the next connect sends the size.
            }
          }
        }
        rescaleDisplay(true);
      }, 150);
    });

    resizeObserver.observe(container);
    return () => resizeObserver.disconnect();
  }, [
    containerRef,
    clientRef,
    resizeTimeoutRef,
    isConnectingRef,
    lastSentSizeRef,
    followsContainer,
    protocol,
    dpi,
    rescaleDisplay,
  ]);
}
