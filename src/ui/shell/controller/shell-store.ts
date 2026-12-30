import { createListeners } from "@/lib/listeners";
import { useSyncExternalStore } from "react";
import type { ShellController } from "./types";

export interface ShellStore<T = ShellController> {
  get: () => T;
  subscribe: (listener: () => void) => () => void;
  set: (next: T) => void;
}

/**
 * Holds a value for a context that never changes identity, so each component
 * redraws only for what it reads.
 */
export function createShellStore<T = ShellController>(
  initial: T,
): ShellStore<T> {
  let value = initial;
  const changes = createListeners();
  return {
    get: () => value,
    subscribe: changes.subscribe,
    set(next) {
      value = next;
      changes.emit();
    },
  };
}

/**
 * The last rendered shell, for code that renders outside the shell's React
 * tree (a plugin component in an overlay, the plugin bridge). Inside the
 * shell, the store in the context is the same value.
 */
let current: ShellController | null = null;
const listeners = createListeners();

export function publishShellController(next: ShellController | null): void {
  if (next === current) return;
  current = next;
  listeners.emit();
}

export function useShellSnapshot(): ShellController | null {
  return useSyncExternalStore(
    listeners.subscribe,
    () => current,
    () => current,
  );
}
