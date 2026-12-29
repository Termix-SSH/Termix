import { useSyncExternalStore } from "react";
import { createListeners } from "@/lib/listeners";

/**
 * Which host's connection check is open. Kept outside the screens, so a
 * terminal that retries behind the dialog does not close it.
 */
let current: string | null = null;
const listeners = createListeners();

export function openConnectionCheck(hostId: string | number | null): void {
  current = hostId === null ? null : String(hostId);
  listeners.emit();
}

export const useOpenCheck = () =>
  useSyncExternalStore(listeners.subscribe, () => current);
