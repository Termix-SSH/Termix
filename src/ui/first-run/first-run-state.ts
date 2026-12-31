import type { UiOnboardingState } from "@/types/ui-preferences";

/** The id the first run is recorded under in the onboarding state. */
export const FIRST_RUN_ID = "first-run";

/** Never finished or skipped any first run, old or new. */
export function neverRan(state: UiOnboardingState | undefined): boolean {
  if (!state) return false;
  return Object.keys(state.seen ?? {}).length === 0 && !state.completedAt;
}

/**
 * Whether to show the first run: right after this page made the account,
 * or on a desktop app with nothing in it yet. Updated installs never see
 * it, since they have finished or skipped a run before.
 */
export function shouldShowFirstRun(input: {
  state: UiOnboardingState | undefined;
  justCreated: boolean;
  localDesktop: boolean;
  hostCount: number | null;
  borrowed: boolean;
}): boolean {
  if (input.borrowed || !neverRan(input.state)) return false;
  if (input.justCreated) return true;
  return input.localDesktop && input.hostCount === 0;
}
