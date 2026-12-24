import { desktopBridge } from "@/lib/desktop-bridge";
import type { DesktopBridge } from "@/types/desktop-bridge";

const OVERLAY = [
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="listbox"]',
  "[data-radix-popper-content-wrapper]",
].join(",");

export function embeddedViewApi(): DesktopBridge["embeddedView"] | null {
  return desktopBridge()?.embeddedView ?? null;
}

// A native view is drawn above the page, so anything the page opens over it
// has to hide it first.
export function overlayOpen(host: HTMLElement): boolean {
  return Array.from(document.querySelectorAll(OVERLAY)).some(
    (node) => !host.contains(node),
  );
}
