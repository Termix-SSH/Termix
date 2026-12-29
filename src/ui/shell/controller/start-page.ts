import { getTabType } from "@/registry/tab-registry";

/**
 * The page to open after sign in, or null to stay on the dashboard. Only
 * when no tabs came back and the user has not opened something else yet.
 */
export function startPageToOpen(
  startPage: string,
  activeTabId: string,
  restored: boolean,
): string | null {
  if (restored || activeTabId !== "dashboard") return null;
  if (!startPage || startPage === "dashboard") return null;
  const def = getTabType(startPage);
  if (!def || def.requiresHost) return null;
  return startPage;
}
