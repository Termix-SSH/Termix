import { createListeners } from "@/lib/listeners";
import { useSyncExternalStore } from "react";

/**
 * The terminal theme the host editor is previewing, so an open terminal for
 * that host can show it before the host is saved. Null when nothing is being
 * previewed.
 */
let preview: string | null = null;
const listeners = createListeners();

export function setThemePreview(theme: string | null): void {
  if (theme === preview) return;
  preview = theme;
  listeners.emit();
}

export function useThemePreview(): string | null {
  return useSyncExternalStore(
    listeners.subscribe,
    () => preview,
    () => preview,
  );
}
