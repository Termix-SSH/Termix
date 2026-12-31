/** Keeps the screen on while a session is open, if this device asks for it. */

import { useEffect, useSyncExternalStore } from "react";
import { createListeners } from "@/lib/listeners";
import { readLocal, saveLocal } from "@/lib/local-storage";

const KEY = "termix.keepScreenOn";
const changed = createListeners();

export const keepScreenOn = () => readLocal(KEY) === "true";

export function setKeepScreenOn(on: boolean): void {
  saveLocal(KEY, String(on));
  changed.emit();
  // Loads the part that holds the lock (lib/device-extras).
  window.dispatchEvent(new Event("termix:device"));
}

export const useKeepScreenOn = () =>
  useSyncExternalStore(changed.subscribe, keepScreenOn);

/** Why the screen can't be kept on here, or null when it can. */
export function wakeLockProblem(): "insecure" | "unsupported" | null {
  if ("wakeLock" in navigator) return null;
  return window.isSecureContext ? "unsupported" : "insecure";
}

export function useWakeLock(sessionOpen: boolean): void {
  const wanted = useKeepScreenOn() && sessionOpen;

  useEffect(() => {
    if (!wanted || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let asking = false;
    let done = false;
    // The browser lets the lock go whenever the page is hidden.
    const take = async () => {
      if (asking || (lock && !lock.released)) return;
      if (document.visibilityState !== "visible") return;
      asking = true;
      try {
        const next = await navigator.wakeLock.request("screen");
        if (done) await next.release();
        else lock = next;
      } catch {
        // Refused, such as on a low battery. The next return tries again.
      } finally {
        asking = false;
      }
    };
    void take();
    const onVisible = () => void take();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      done = true;
      document.removeEventListener("visibilitychange", onVisible);
      void lock?.release().catch(() => {});
    };
  }, [wanted]);
}
