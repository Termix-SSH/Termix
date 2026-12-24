import { createContext, useContext } from "react";
import {
  PRESETS,
  type UiAreaKey,
  type UiAreaPreferences,
  type UiPluginPresets,
  type UiPreferences,
  type UiPreset,
} from "@/types/ui-preferences";
import type { OverviewLayouts } from "@/types/overview-layout";

export interface UiPreferencesContextValue {
  preferences: UiPreferences;
  loaded: boolean;
  resolve: <A extends UiAreaKey>(area: A) => UiAreaPreferences[A];
  setPreset: (preset: UiPreset) => void;
  setOverride: <A extends UiAreaKey, K extends keyof UiAreaPreferences[A]>(
    area: A,
    key: K,
    value: UiAreaPreferences[A][K] | null,
  ) => void;
  clearArea: (area: UiAreaKey) => void;
  clearAllOverrides: () => void;
  /**
   * Records onboarding steps as seen (per-step max, never lowered).
   * `completed` stamps completedAt the first time a run finishes, and
   * `baselineDone` clears the carried-over-user flag.
   */
  markOnboardingSeen: (
    seen: Record<string, number>,
    options?: {
      completed?: boolean;
      skipped?: boolean;
      baselineDone?: boolean;
    },
  ) => void;
  /** Sends any queued change now instead of after the debounce. */
  flushNow: () => Promise<void>;
  /** A plugin's own area, from the presets it declared. */
  resolvePlugin: (
    pluginId: string,
    presets: UiPluginPresets | undefined,
  ) => Record<string, unknown>;
  setPluginOverride: (pluginId: string, key: string, value: unknown) => void;
  /** Replaces the host Overview layouts. Undefined goes back to the default. */
  setOverview: (overview: OverviewLayouts | undefined) => void;
}

export const UiPreferencesContext =
  createContext<UiPreferencesContextValue | null>(null);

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
