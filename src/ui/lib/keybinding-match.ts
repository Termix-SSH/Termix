import { isMacPlatform } from "./tab-jump-hotkey";
import type { CustomKeybinding, KeyCombo } from "@/types/keybindings";

export function eventMatchesCombo(e: KeyboardEvent, combo: KeyCombo): boolean {
  if (e.ctrlKey !== combo.ctrl) return false;
  if (e.altKey !== combo.alt) return false;
  if (e.shiftKey !== combo.shift) return false;
  if (e.metaKey !== combo.meta) return false;
  const actual = combo.isCode ? e.code : e.key.toLowerCase();
  return actual === combo.key;
}

export function findMatchingKeybinding(
  e: KeyboardEvent,
  bindings: CustomKeybinding[],
): CustomKeybinding | undefined {
  return bindings.find((kb) => eventMatchesCombo(e, kb.combo));
}

function metaKeyName(): string {
  if (isMacPlatform()) return "Cmd";
  return /Win/.test(globalThis.navigator?.platform ?? "") ? "Win" : "Super";
}

/** The keys of a combo in order, with key codes like KeyB shown as B. */
export function comboKeys(combo: KeyCombo): string[] {
  const parts: string[] = [];
  if (combo.ctrl) parts.push("Ctrl");
  if (combo.alt) parts.push("Alt");
  if (combo.shift) parts.push("Shift");
  if (combo.meta) parts.push(metaKeyName());
  const key = combo.key.replace(/^(Key|Digit)(.)$/, "$2");
  parts.push(key.length === 1 ? key.toUpperCase() : key);
  return parts;
}

export function formatCombo(combo: KeyCombo): string {
  return comboKeys(combo).join(" + ");
}
