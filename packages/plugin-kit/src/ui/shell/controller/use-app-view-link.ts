import { useEffect } from "react";
import { getTabType, useTabTypes } from "@/shell/tab-registry";
import type { TabShellCallbacks } from "@/shell/tab-registry";

/**
 * A `?view=` link that a tab claims with `appViews` opens the app instead of
 * a full-screen page. The link waits here while the app starts, then opens
 * that tab with the link as its data.
 */
interface AppViewLink {
  type: string;
  view: string;
  params: Record<string, string>;
}

let pending: AppViewLink | null = null;

/** Keeps a link for the shell to open once its tabs are back. */
export function holdAppViewLink(
  type: string,
  view: string,
  params: Record<string, string>,
): void {
  pending = { type, view, params };
}

/**
 * Opens the held link's tab once the saved tabs are restored, so it lands
 * in front of them. A tab type that is still missing when plugins settle
 * drops the link.
 */
export function useAppViewLink({
  tabsReady,
  pluginsSettled,
  openTab,
}: {
  tabsReady: boolean;
  pluginsSettled: boolean;
  openTab: TabShellCallbacks["openTab"];
}): void {
  // A plugin in a frame registers its tab once its frame has started.
  const types = useTabTypes();

  useEffect(() => {
    if (!tabsReady || !pending) return;
    const link = pending;
    if (!getTabType(link.type)) {
      if (pluginsSettled) pending = null;
      return;
    }
    pending = null;
    openTab(null, link.type, {
      data: { viewLink: { view: link.view, params: link.params } },
    });
  }, [tabsReady, pluginsSettled, types, openTab]);
}

/** Test seam. */
export function resetAppViewLink(): void {
  pending = null;
}
