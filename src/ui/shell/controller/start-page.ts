import { getTabType } from "@/registry/tab-registry";
import { startPageWorkspace } from "@/types/saved-workspaces/payload";

/** The action that opens a saved workspace as the start page. */
export const OPEN_START_WORKSPACE = "saved-workspaces.openStart";

/**
 * The page or saved workspace to open after sign in, or null to stay on the dashboard. Only
 * when no tabs came back and the user has not opened something else yet.
 */
export function startPageToOpen(
  startPage: string,
  activeTabId: string,
  restored: boolean,
): string | null {
  if (restored || activeTabId !== "dashboard") return null;
  if (startPageWorkspace(startPage)) return startPage;
  if (!startPage || startPage === "dashboard") return null;
  const def = getTabType(startPage);
  if (!def || def.requiresHost) return null;
  return startPage;
}
