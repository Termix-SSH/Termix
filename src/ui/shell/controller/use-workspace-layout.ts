import { useEffect, type MutableRefObject } from "react";
import { useTranslation } from "react-i18next";
import type { ConfirmOptions } from "@/components/surface/surface-hooks";
import type { WorkspacePayload, WorkspaceTabSnapshot } from "@/types/ui-types";
import { isSessionTabType } from "@/registry/tab-registry";
import { createId } from "@/lib/create-id";
import { rightDockableIds } from "@/sidebar/rail-items";
import {
  buildLayoutPayload,
  resolveLayoutSplits,
  resolveLayoutTabTarget,
  snapshotData,
} from "@/shell/shell-layout";
import { canCloseTab } from "@/shell/tab-close-guards";
import { setGroupFolded } from "@/shell/tab-groups";
import { captureTabs, openableHere } from "@/shell/workspace";
import { makeSplitTab } from "@/shell/split/split-tabs";
import { listPanes } from "@/shell/split/split-tree";
import { setShellLayoutProvider } from "@/registry/shell-bridge";
import { useSplitLabel, type TabsState } from "./use-tabs";
import { HOME_ID } from "./tabs-state";
import type { ShellRegions } from "./types";

/** The name a tab gets back. One named after its host follows the host. */
function nameToRestore(snapshot: WorkspaceTabSnapshot): string | undefined {
  if (snapshot.customLabel) return snapshot.customLabel;
  const bare = snapshot.label.replace(/ \(\d+\)$/, "");
  return bare === snapshot.hostNameSnapshot ? undefined : snapshot.label;
}

/** Saving and applying a whole arrangement, for workspaces and plugins. */
export function useWorkspaceLayout(
  tabsState: TabsState,
  regions: ShellRegions,
  confirmRef: MutableRefObject<
    ((options: ConfirmOptions) => Promise<boolean>) | null
  >,
) {
  const { t } = useTranslation();
  const splitLabel = useSplitLabel();
  const { store, tabsReady } = tabsState;

  function buildWorkspacePayload(): WorkspacePayload {
    const { tabs, activeId } = store.get();
    return buildLayoutPayload({
      tabs,
      activeTabId: activeId,
      sidebar: {
        left: {
          view: regions.left.view,
          open: regions.left.open,
          width: regions.left.width,
        },
        right: {
          view: regions.right.view,
          open: regions.right.view !== null,
          width: regions.right.width,
        },
      },
    });
  }

  async function applyLayout(
    payload: WorkspacePayload,
    name: string,
    replace = true,
  ): Promise<{ skipped: string[] }> {
    if (replace) {
      // Tear down the current arrangement the same way an individual tab close does.
      for (const tab of store.get().tabs) {
        tabsState.doCloseTab(tab.id);
      }
    }
    // Tabs are added in the background so none is pulled into a pane of the
    // old layout, and the one in front is picked at the end.
    store.dispatch({ type: "aim", aim: null });
    const slotIdToNewTabId = new Map<string, string>();
    const skippedTabs: string[] = [];

    for (const snapshot of payload.tabs) {
      const target = resolveLayoutTabTarget(
        snapshot,
        tabsState.hostsRef.current,
      );

      if (target.kind === "skip") {
        const name = snapshot.hostNameSnapshot || snapshot.label;
        if (!skippedTabs.includes(name)) skippedTabs.push(name);
        continue;
      }

      if (target.kind === "singleton") {
        const newTabId = tabsState.openSingletonTab(
          snapshot.type,
          undefined,
          target.host,
          snapshotData(snapshot),
          undefined,
          true,
        );
        slotIdToNewTabId.set(snapshot.slotId, newTabId ?? snapshot.type);
        continue;
      }

      if (target.kind === "host") {
        const newTabId = tabsState.openTab(
          target.host,
          snapshot.type,
          {
            instanceId: createId(),
            restoredSessionId: null,
            savedLabel: nameToRestore(snapshot),
          },
          { data: snapshotData(snapshot), background: true },
        );
        slotIdToNewTabId.set(snapshot.slotId, newTabId);
      }
    }

    const splitIdBySlotId = new Map<string, string>();
    const splitIdByTabId = new Map<string, string>();
    let firstSplitId: string | null = null;
    resolveLayoutSplits(payload, slotIdToNewTabId).forEach((saved, index) => {
      const splitTab = makeSplitTab(
        createId(),
        saved.label || name || splitLabel(index + 1),
        saved.split,
      );
      if (saved.slotId) splitIdBySlotId.set(saved.slotId, splitTab.id);
      for (const pane of listPanes(saved.split.root)) {
        if (pane.tabId) splitIdByTabId.set(pane.tabId, splitTab.id);
      }
      firstSplitId ??= splitTab.id;
      store.dispatch({
        type: "splitAdd",
        split: splitTab,
        background: true,
      });
    });

    const tabIdBySlot = new Map([...slotIdToNewTabId, ...splitIdBySlotId]);
    store.dispatch({ type: "arrange", payload, tabIdBySlot });

    // A tab that now sits in a split is shown through its split.
    const shownAs = (tabId: string | undefined) =>
      tabId && (splitIdByTabId.get(tabId) ?? tabId);
    const [firstOpened] = slotIdToNewTabId.values();
    const front =
      (payload.activeSlotId &&
        shownAs(tabIdBySlot.get(payload.activeSlotId))) ||
      firstSplitId ||
      shownAs(firstOpened) ||
      (replace ? HOME_ID : null);
    if (front) store.dispatch({ type: "activate", id: front });

    // Older payloads predate the sidebar field, so leave the docks alone then.
    const sidebar = payload.sidebar;
    if (sidebar) {
      if (sidebar.left.view) {
        regions.left.setView(
          sidebar.left.view === "split-screen" ? "hosts" : sidebar.left.view,
        );
      }
      regions.left.setOpen(sidebar.left.open);
      if (sidebar.left.width) regions.left.setWidth(sidebar.left.width);

      const right = sidebar.right.open ? sidebar.right.view : null;
      regions.right.setView(
        right && rightDockableIds().includes(right) ? right : null,
      );
      if (sidebar.right.width) regions.right.setWidth(sidebar.right.width);
    }

    return { skipped: skippedTabs };
  }

  /** Whether everything open may close. Asks once about live sessions. */
  async function mayCloseAll(name: string): Promise<boolean> {
    const open = store.get().tabs;
    const live = await Promise.all(
      open.map(
        (tab) =>
          isSessionTabType(tab.type) &&
          tab.terminalRef?.current?.isConnected?.(),
      ),
    );
    const count = live.filter(Boolean).length;
    const ask = confirmRef.current;
    if (count > 0 && ask) {
      const ok = await ask({
        title: t("nav.replaceTabsTitle", { name }),
        description: t("nav.replaceTabsBody", { count }),
        confirmLabel: t("nav.replaceTabs"),
      });
      if (!ok) return false;
    }
    for (const tab of open) {
      const guard = tab.terminalRef?.current?.confirmClose;
      if (guard && !(await guard())) return false;
      if (!(await canCloseTab(tab.id, ask ?? undefined))) return false;
    }
    return true;
  }

  async function openWorkspace(
    saved: WorkspacePayload,
    { name, replace }: { name: string; replace: boolean },
  ): Promise<{ skipped: string[] } | null> {
    if (replace && !(await mayCloseAll(name))) return null;
    const { payload, skipped } = openableHere(saved);
    const applied = await applyLayout(payload, name, replace);
    for (const group of new Set(
      [...payload.tabs, ...(payload.splits ?? [])].map((tab) => tab.group),
    )) {
      if (group) setGroupFolded(group, false);
    }
    return { skipped: [...skipped, ...applied.skipped] };
  }

  useEffect(() => {
    setShellLayoutProvider({
      getLayout: () => (tabsReady ? buildWorkspacePayload() : null),
      applyLayout: (layout, options) =>
        applyLayout(layout as WorkspacePayload, options?.name ?? ""),
      capture: () =>
        tabsReady
          ? captureTabs(store.get().tabs, store.get().activeId)
          : Promise.resolve(null),
      open: openWorkspace,
    });
  });
}
