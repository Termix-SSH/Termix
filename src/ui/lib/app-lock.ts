import { useEffect, useSyncExternalStore } from "react";
import type { DesktopLockSettings } from "@/types/desktop-bridge";
import { desktopBridge } from "./desktop-bridge";

/**
 * The desktop app's lock, as main reports it. The page can set it up and turn
 * it on, never open it: that is the lock window's own business.
 */

let settings: DesktopLockSettings | null = null;
let asked = false;
const listeners = new Set<() => void>();

export function setAppLock(next: DesktopLockSettings | null): void {
  settings = next;
  for (const listener of listeners) listener();
}

export async function loadAppLock(): Promise<void> {
  const next = await desktopBridge()?.appLock?.get();
  if (next) setAppLock(next);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Null outside the desktop app and until main has answered. */
export function useAppLock(): DesktopLockSettings | null {
  useEffect(() => {
    if (asked) return;
    asked = true;
    loadAppLock().catch(() => {
      asked = false;
    });
  }, []);
  return useSyncExternalStore(subscribe, () => settings);
}

/** Does nothing while no PIN is set. */
export function lockApp(): void {
  void desktopBridge()
    ?.appLock?.lock()
    .catch(() => {});
}
