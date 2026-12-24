import { useContext } from "react";
import {
  type UiPreferencesContextValue,
  UiPreferencesContext,
} from "@/contexts/UiPreferencesContext";
import {
  type UiAreaKey,
  type UiAreaPreferences,
  PRESETS,
} from "@/types/ui-preferences";

export function useUiPreferencesContext(): UiPreferencesContextValue | null {
  return useContext(UiPreferencesContext);
}

/**
 * Effective settings for one area. Falls back to the balanced preset (today's
 * behavior) outside a provider, so components rendered in isolation -- tests,
 * Electron sub-windows -- behave exactly as they did before presets existed
 * rather than crashing or silently going Simple.
 */
export function useAreaPreferences<A extends UiAreaKey>(
  area: A,
): UiAreaPreferences[A] {
  const ctx = useContext(UiPreferencesContext);
  if (!ctx) return PRESETS.balanced[area];
  return ctx.resolve(area);
}

export function useUiPreference<
  A extends UiAreaKey,
  K extends keyof UiAreaPreferences[A],
>(area: A, key: K): UiAreaPreferences[A][K] {
  return useAreaPreferences(area)[key];
}
