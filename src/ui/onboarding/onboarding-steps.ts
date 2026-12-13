import { BarChart3, MonitorDown, Shield } from "lucide-react";
import { CORE_ONBOARDING_STEPS } from "@/types/onboarding";
import { SecurityStep } from "./steps/SecurityStep";
import { DesktopUpdatesStep } from "./steps/DesktopUpdatesStep";
import { desktopUpdates } from "@/lib/desktop-updates";
import { FirstRunLine } from "@/features/telemetry/FirstRunLine";
import type { OnboardingStepDef } from "./onboarding-registry";

/**
 * Core onboarding as data: only choices, no tour. Plugin steps slot in
 * between these by section (see SECTION_POSITION). To show a changed step
 * again to people who saw it, bump its version in CORE_ONBOARDING_STEPS;
 * only that step reruns.
 */
export const CORE_STEPS: OnboardingStepDef[] = [
  {
    id: "usage-stats",
    version: CORE_ONBOARDING_STEPS["usage-stats"],
    titleKey: "features.telemetry.plugin.name",
    icon: BarChart3,
    Component: FirstRunLine,
    audience: "admin",
    position: 10,
  },
  {
    id: "desktop-updates",
    version: CORE_ONBOARDING_STEPS["desktop-updates"],
    titleKey: "desktopUpdates.onboardingTitle",
    icon: MonitorDown,
    Component: DesktopUpdatesStep,
    audience: "all",
    position: 25,
    // App Store builds have no updater.
    isRelevant: (ctx) => ctx.isDesktop && desktopUpdates() !== null,
  },
  {
    id: "security",
    version: CORE_ONBOARDING_STEPS.security,
    titleKey: "onboarding.securityTitle",
    icon: Shield,
    Component: SecurityStep,
    audience: "all",
    position: 90,
    // The desktop signs its local account in by itself, so a second factor
    // set up there would never be asked for.
    isRelevant: (ctx) => !ctx.isDesktop && ctx.canEnrollSecondFactor === true,
  },
];
