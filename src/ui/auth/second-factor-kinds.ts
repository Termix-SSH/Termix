import type { SecondFactorRef } from "@/api/auth-methods-api";
import { keyProblem } from "@/auth/key-problems";

/** Whether the shell can draw this second factor by itself. */
export function canDrawSecondFactor(factor: SecondFactorRef): boolean {
  return !!factor.prompt;
}

/** Whether it can work here. A key never does over plain http, for one. */
export function canUseSecondFactor(factor: SecondFactorRef): boolean {
  return factor.prompt?.kind !== "webauthn" || keyProblem() === null;
}

/**
 * The factors to offer. A server that named none (a redirect login that
 * only passed ids, or none at all) gets every factor this page can draw.
 */
export function factorsToShow(
  asked: SecondFactorRef[],
  known: SecondFactorRef[],
  uis: { id: string; pluginId?: string; titleKey: string }[],
): SecondFactorRef[] {
  const base: SecondFactorRef[] =
    asked.length > 0
      ? asked
      : [
          ...known.filter(
            (factor) =>
              canDrawSecondFactor(factor) && canUseSecondFactor(factor),
          ),
          ...uis
            .filter((ui) => !known.some((factor) => factor.id === ui.id))
            .map((ui) => ({
              id: ui.id,
              pluginId: ui.pluginId ?? "",
              labelKey: ui.titleKey,
            })),
        ];
  return base.map((factor) => {
    const found = known.find((entry) => entry.id === factor.id);
    return {
      ...found,
      ...factor,
      pluginId: factor.pluginId || found?.pluginId || "",
      labelKey: factor.labelKey || found?.labelKey || "",
      prompt: factor.prompt ?? found?.prompt,
    };
  });
}
