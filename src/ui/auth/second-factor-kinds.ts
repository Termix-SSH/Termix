import type { SecondFactorRef } from "@/api/auth-methods-api";
import { webAuthnSupported } from "@/auth/webauthn-browser";

/** Whether the shell can draw this second factor by itself. */
export function canDrawSecondFactor(factor: SecondFactorRef): boolean {
  if (!factor.prompt) return false;
  return factor.prompt.kind !== "webauthn" || webAuthnSupported();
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
          ...known.filter((factor) => canDrawSecondFactor(factor)),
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
