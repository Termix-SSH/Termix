import type { Tab, WorkspacePayload } from "@/types/ui-types";
import { savableTabData } from "@/types/saved-workspaces/payload";
import { getTabType } from "@/registry/tab-registry";
import {
  buildLayoutPayload,
  CORE_UNSAVED,
  isCapturableTabType,
} from "./shell-layout";
import { isSplitTab } from "./split/split-tabs";
import { clusterGroups } from "./tab-groups";

/** The parts of saving and opening a workspace that need no React. */

const isPage = (tab: Tab) => CORE_UNSAVED.has(tab.type);

// A host that was never saved can't be found again.
const canSave = (tab: Tab) =>
  isCapturableTabType(tab.type) && (!tab.host || !!tab.host.syncId);

async function withFolder(tab: Tab): Promise<Tab> {
  const data = savableTabData(tab.data) ?? {};
  const handle = tab.terminalRef?.current as
    { folderToSave?: () => Promise<string | null> } | null | undefined;
  const folder = await handle?.folderToSave?.().catch(() => null);
  if (folder) data.initialPath = folder;
  return { ...tab, data: Object.keys(data).length > 0 ? data : undefined };
}

/** What is open now, with the folder each terminal is in. */
export async function captureTabs(
  tabs: Tab[],
  activeTabId: string,
): Promise<{ payload: WorkspacePayload; skipped: string[] }> {
  const kept = await Promise.all(
    tabs
      .filter((tab) => isSplitTab(tab) || canSave(tab))
      .map((tab) => (isSplitTab(tab) ? tab : withFolder(tab))),
  );
  return {
    payload: buildLayoutPayload({ tabs: kept, activeTabId }),
    skipped: tabs
      .filter((tab) => !isPage(tab) && !canSave(tab))
      .map((tab) => tab.label),
  };
}

/** The payload without tabs no part of this app can show, and their names. */
export function openableHere(payload: WorkspacePayload): {
  payload: WorkspacePayload;
  skipped: string[];
} {
  const gone = payload.tabs.filter((tab) => !getTabType(tab.type));
  return {
    payload: {
      ...payload,
      tabs: payload.tabs.filter((tab) => !gone.includes(tab)),
    },
    skipped: gone.map((tab) => tab.customLabel || tab.label),
  };
}

/** Puts opened tabs in their saved order, with their own names and groups. */
export function arrangeOpened(
  tabs: Tab[],
  payload: WorkspacePayload,
  tabIdBySlot: ReadonlyMap<string, string>,
): Tab[] {
  const saved = new Map(
    [...payload.tabs, ...(payload.splits ?? [])].flatMap((entry) => {
      const id = tabIdBySlot.get(entry.slotId);
      return id ? [[id, entry] as const] : [];
    }),
  );
  const order = new Map(
    (payload.order ?? []).map((slotId, index) => [
      tabIdBySlot.get(slotId),
      index,
    ]),
  );
  const place = (tab: Tab) => order.get(tab.id) ?? order.size;
  const opened = tabs
    .filter((tab) => saved.has(tab.id))
    .sort((a, b) => place(a) - place(b))
    .map((tab) => {
      const entry = saved.get(tab.id);
      if (!entry) return tab;
      const name = "customLabel" in entry ? entry.customLabel : undefined;
      return {
        ...tab,
        ...(entry.group ? { group: entry.group } : {}),
        ...(name ? { label: name, customLabel: name } : {}),
      };
    });
  return clusterGroups([
    ...tabs.filter((tab) => !saved.has(tab.id)),
    ...opened,
  ]);
}
