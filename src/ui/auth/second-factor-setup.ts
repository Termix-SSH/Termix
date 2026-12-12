import { getUserInfo } from "@/main-axios";

/** sessions.restriction while a login rule wants a second factor set up. */
export const SECOND_FACTOR_SETUP = "second-factor-setup";

export async function needsSecondFactorSetup(): Promise<boolean> {
  const info = await getUserInfo().catch(() => null);
  return info?.restriction === SECOND_FACTOR_SETUP;
}
