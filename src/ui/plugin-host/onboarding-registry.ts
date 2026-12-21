import type { ComponentType } from "react";
import type { LucideIcon } from "lucide-react";
import type {
  OnboardingMode,
  OnboardingSection,
  OnboardingStepProps,
} from "@/app-api";
import { createRegistry } from "@/lib/registry";

/*
 * registerOnboardingStep stays in the plugin API, so steps are still kept
 * here (and plugin tests can render them), but nothing shows them since
 * Termix 27.1.0.
 */

export type { OnboardingMode, OnboardingStepProps };

export interface OnboardingCtx {
  mode: OnboardingMode;
  isAdmin: boolean;
  isDesktop: boolean;
  has: (permission: string) => boolean;
  /** Whether a sign in plugin offers a passkey or authenticator to set up. */
  canEnrollSecondFactor?: boolean;
}

export interface OnboardingStepDef {
  /** The key stored in the seen map: a core id, or `<pluginId>:<id>`. */
  id: string;
  pluginId?: string;
  version: number;
  titleKey: string;
  descriptionKey?: string;
  icon?: LucideIcon | ComponentType<{ size?: number; className?: string }>;
  Component: ComponentType<OnboardingStepProps>;
  audience: "all" | "admin";
  permission?: string;
  /** Position in the flow; plugin steps get theirs from their section. */
  position: number;
  isRelevant?: (ctx: OnboardingCtx) => boolean;
  /** Skip stays hidden until this step has been confirmed. */
  required?: boolean;
  /** Older step keys this one took over; seeing one counts as seeing this. */
  replaces?: string[];
}

/** Where each section of plugin steps sits among the core steps. */
export const SECTION_POSITION: Record<OnboardingSection, number> = {
  start: 25,
  setup: 50,
  explore: 80,
  security: 95,
};

/** An explicit position stays inside the flow, before the last core step. */
const MIN_POSITION = 1;
const MAX_POSITION = 99;

export const onboardingSteps = createRegistry<OnboardingStepDef>();

/** Plugin steps sort inside their section by order, then key. */
export function sectionPosition(
  section: OnboardingSection | undefined,
  order = 0,
  position?: number,
): number {
  if (typeof position === "number" && Number.isFinite(position)) {
    return Math.max(MIN_POSITION, Math.min(MAX_POSITION, position));
  }
  const base = SECTION_POSITION[section ?? "explore"];
  return base + Math.max(-1, Math.min(1, order / 1000)) * 0.4;
}
