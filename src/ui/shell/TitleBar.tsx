import { useEffect, useState } from "react";
import { isElectron } from "@/lib/electron";
import { useBranding } from "@/contexts/branding";

import { kit } from "@/components/kit-looks";
import { desktopBridge } from "@/lib/desktop-bridge";
/**
 * The height of the bar the desktop app draws on top of its window. The
 * Electron main process uses the same number for the window controls the
 * system draws, so both line up.
 */
const TITLE_BAR_HEIGHT = 28;

/**
 * How far content starts below the top of the window. The bar sets the
 * variable only while it shows, so it is 0 on the web, in full screen and in
 * windows that keep the native title bar.
 */
export const TITLE_BAR_OFFSET = "var(--termix-titlebar-height, 0%)";

/** Room the macOS traffic lights take on the left. */
const MAC_TRAFFIC_LIGHTS_WIDTH = 78;
/** Room the Windows and Linux window controls take on the right. */
const OVERLAY_CONTROLS_WIDTH = 140;

type Platform = "darwin" | "win32" | "linux" | "other";

/**
 * The title bar of the desktop app. The system draws its own frame, so the
 * bar is drawn by the app instead: it takes the colors of the active theme
 * and keeps the window controls the system draws on top of it.
 */
export function TitleBar() {
  const [platform, setPlatform] = useState<Platform | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!isElectron()) return;
    let cancelled = false;
    const api = desktopBridge();
    if (typeof api?.getPlatform === "function") {
      void api
        .getPlatform()
        .then((value: string) => {
          if (!cancelled) setPlatform(value as Platform);
        })
        .catch(() => {});
    } else {
      // Without the bridge, fall back to what the user agent says.
      setPlatform(/mac/i.test(navigator.userAgent) ? "darwin" : "other");
    }

    // Without the bridge, always show the bar.
    if (typeof api?.getTitleBarVisible === "function") {
      void api
        .getTitleBarVisible()
        .then((value) => {
          if (!cancelled) setVisible(value);
        })
        .catch(() => {});
    } else {
      setVisible(true);
    }
    const unsubscribe = api?.onTitleBarVisibleChange?.(setVisible);
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);

  const shown = isElectron() && platform !== null && visible;

  useEffect(() => {
    if (!shown) return;
    const root = document.documentElement;
    root.style.setProperty("--termix-titlebar-height", `${TITLE_BAR_HEIGHT}px`);
    return () => {
      root.style.removeProperty("--termix-titlebar-height");
    };
  }, [shown]);

  if (!shown) return null;

  const isMac = platform === "darwin";
  const hasOverlayControls = platform === "win32" || platform === "linux";

  return (
    <div
      data-platform={platform}
      className={`termix-titlebar fixed inset-x-0 top-0 z-[70] flex items-center ${kit.frame} ${kit.lineBottom}`}
      style={{ height: TITLE_BAR_HEIGHT }}
    >
      {isMac && (
        <div
          className="shrink-0"
          style={{ width: MAC_TRAFFIC_LIGHTS_WIDTH }}
          aria-hidden="true"
        />
      )}

      <TitleLabel />

      <div className="flex-1" />

      {hasOverlayControls && (
        <div
          className="shrink-0"
          style={{ width: OVERLAY_CONTROLS_WIDTH }}
          aria-hidden="true"
        />
      )}
    </div>
  );
}

/** The name of the app, centered like the native bars do. */
function TitleLabel() {
  const { appName } = useBranding();
  return (
    <div className="pointer-events-none absolute inset-x-0 flex items-center justify-center">
      <span className="truncate px-3 text-normal font-strong text-fg-dim">
        {appName}
      </span>
    </div>
  );
}
