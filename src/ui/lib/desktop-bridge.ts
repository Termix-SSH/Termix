import type { DesktopBridge } from "@/types/desktop-bridge";

/**
 * What the desktop app's preload script gives the page, or undefined in a
 * browser. Read it here, not from window.electronAPI: that global has the
 * plugin SDK's older type.
 */
export function desktopBridge(): DesktopBridge | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { electronAPI?: DesktopBridge }).electronAPI;
}
