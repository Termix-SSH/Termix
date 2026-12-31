import { isMacPlatform } from "@/lib/tab-jump-hotkey";

/** Ctrl+Shift+Up and Down, and Cmd+Up and Down on a Mac. */
export function commandJumpDirection(e: KeyboardEvent): -1 | 1 | null {
  const direction = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : null;
  if (!direction || e.altKey) return null;
  const usual = e.ctrlKey && e.shiftKey && !e.metaKey;
  const mac = e.metaKey && !e.ctrlKey && !e.shiftKey && isMacPlatform();
  return usual || mac ? direction : null;
}
