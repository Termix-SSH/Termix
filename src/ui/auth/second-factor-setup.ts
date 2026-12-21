import { getUserInfo } from "@/api/auth-api";

/** sessions.restriction while a login rule wants a second factor set up. */
export const SECOND_FACTOR_SETUP = "second-factor-setup";

/** whenUnknown is the answer when the check itself fails. */
export async function needsSecondFactorSetup(
  whenUnknown = false,
): Promise<boolean> {
  const info = await getUserInfo().catch(() => null);
  if (!info) return whenUnknown;
  return info.restriction === SECOND_FACTOR_SETUP;
}
