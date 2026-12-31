/** The keys a shell action is bound to now, to show beside its menu item. */
import { useSyncExternalStore } from "react";
import { comboKeys } from "@/lib/keybinding-match";
import { createListeners } from "@/lib/listeners";
import type { CustomKeybinding } from "@/types/keybindings";
import { useKeybindingDefaults } from "@/registry/keybinding-registry";

let custom: readonly CustomKeybinding[] = [];
const listeners = createListeners();

export function setCustomShortcuts(next: readonly CustomKeybinding[]): void {
  custom = next;
  listeners.emit();
}

/** The user's binding, else the default, else nothing when it was turned off. */
export function useShortcutKeys(actionId: string): string[] | null {
  const own = useSyncExternalStore(listeners.subscribe, () => custom);
  const defaults = useKeybindingDefaults();
  const bound = own.find((b) => b.enabled && b.action.type === actionId);
  if (bound) return comboKeys(bound.combo);
  if (own.some((b) => b.overridesDefaultId === actionId)) return null;
  const fallback = defaults.find((entry) => entry.id === actionId);
  return fallback ? comboKeys(fallback.combo) : null;
}
