/**
 * Whether this device asks for anything beyond the app itself, so the code for
 * it is only downloaded then.
 */

import { useEffect, useState } from "react";
import { readLocal, saveLocal } from "@/lib/local-storage";
import { hasOpenLink } from "@/lib/open-link";

// The same names as in wake-lock and browser-push, which load later.
const KEEP_SCREEN_ON = "termix.keepScreenOn";
const BROWSER_ALERTS = "termix.browserAlerts";
const LAST_HOST = "termix.lastHost";
const CHANGED = "termix:device";

/** For the "Last host" shortcut. A quick connect has no saved host. */
export function rememberLastHost(id: unknown): void {
  if (Number(id) > 0) saveLocal(LAST_HOST, String(id));
}

export const lastHostId = () => readLocal(LAST_HOST);

const wanted = () =>
  readLocal(KEEP_SCREEN_ON) === "true" ||
  readLocal(BROWSER_ALERTS) === "true" ||
  hasOpenLink();

export function useDeviceExtras(): boolean {
  const [needed, setNeeded] = useState(wanted);
  useEffect(() => {
    const check = () => setNeeded((was) => was || wanted());
    window.addEventListener(CHANGED, check);
    return () => window.removeEventListener(CHANGED, check);
  }, []);
  return needed;
}
