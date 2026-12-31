import type { UpdateStatus } from "../../types/host-metrics/metrics";

/** Waiting updates and a needed restart in one line, or null when unknown. */
export function updateText(
  t: (key: string, options?: Record<string, unknown>) => string,
  updates: UpdateStatus | null | undefined,
): string | null {
  if (!updates) return null;
  const { pending, security, rebootNeeded } = updates;
  const parts = [
    pending === 0 && !rebootNeeded && t("hostsPage.upToDate"),
    !!pending && t("hostsPage.updatesWaiting", { count: pending }),
    !!pending &&
      !!security &&
      t("hostsPage.securityUpdates", { count: security }),
    rebootNeeded && t("hostsPage.restartNeeded"),
  ].filter(Boolean);
  return parts.length ? parts.join(" | ") : null;
}
