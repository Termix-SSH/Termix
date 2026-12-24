import { desktopBridge } from "@/lib/desktop-bridge";
import { isElectron } from "@/main-axios";
import { tokenColor } from "@/theme/token-color";
import { useEffect } from "react";
import { cleanColor } from "@/theme/theme-file";

/**
 * Keeps the window controls the system draws in the colors of the theme.
 * Only Windows and Linux draw them, macOS keeps its own traffic lights.
 *
 * The theme is a class on the root element, so the colors are read from the
 * style sheet whenever it changes.
 */
export function useTitleBarOverlayColors() {
  useEffect(() => {
    if (!isElectron()) return;
    const api = desktopBridge();
    if (typeof api?.setTitleBarOverlay !== "function") return;

    const send = () => {
      // Computed colors always come back as rgb(), whatever format the
      // theme uses (hex, oklch, ...).
      const styles = getComputedStyle(document.body);
      const color =
        toHexColor(sidebarColor()) || toHexColor(styles.backgroundColor);
      if (!color) return;
      api.setTitleBarOverlay({
        color,
        symbolColor: toHexColor(styles.color) || tokenColor("fg"),
      });
    };

    send();
    const observer = new MutationObserver(send);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style"],
    });
    return () => observer.disconnect();
  }, []);
}

/** Turns a CSS or computed color into a hex string. */
export function toHexColor(color: string): string {
  const trimmed = color.trim();
  if (!trimmed || trimmed === "transparent") return "";

  const hex = cleanColor(trimmed);
  if (!hex) return canvasHex(trimmed);
  return hex.slice(7) === "00" ? "" : hex.slice(0, 7);
}

/** The sidebar color of the active theme, which the bar is drawn with. */
export function sidebarColor(): string {
  return getComputedStyle(document.documentElement)
    .getPropertyValue("--tmx-frame")
    .trim();
}

/** Browsers keep oklch() and similar as written, so let a canvas convert. */
export function canvasHex(color: string): string {
  const context = document.createElement("canvas").getContext?.("2d");
  if (!context) return "";
  context.clearRect(0, 0, 1, 1);
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
  return a === 0
    ? ""
    : `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}
