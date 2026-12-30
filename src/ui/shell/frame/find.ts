import {
  getRecentActivity,
  type RecentActivityItem,
} from "@/api/dashboard-api";
import { useEffect, useMemo, useState } from "react";
import { useHostActions } from "@/registry/host-contributions";
import {
  loadPaletteGroup,
  usePaletteEntries,
  usePaletteGroups,
  type PaletteItemDef,
} from "@/registry/palette-registry";
import { useShell, useShellReader } from "@/shell/controller/shell-context";
import { useTranslation } from "@/app-api";
import { useAppLock } from "@/lib/app-lock";
import { usePermissions } from "@/hooks/use-permissions";
import { useInstalledPlugins } from "@/hooks/use-installed-plugins";
import { usePages } from "./pages";
import { findSections, type FindMore } from "./find-sections";
import type { FindSection } from "./find-types";
import { useClosedTabs } from "@/shell/closed-tabs";

/** Settings and docs are searched by code that loads at the first search. */
function useFindMore(searching: boolean): FindMore | null {
  const [more, setMore] = useState<FindMore | null>(null);
  useEffect(() => {
    if (!searching || more) return;
    let live = true;
    void import("./find-more")
      .then((module) => {
        if (live) setMore(module);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [searching, more]);
  return more;
}

/**
 * Everything "Find anything" finds, in sections. The sidebar box shows all
 * but hosts under the filtered tree; the box over the page shows hosts too.
 * Both use this one hook so they always find the same things.
 */
export function useFindSections(
  query: string,
  { hosts: withHosts }: { hosts: boolean },
): FindSection[] {
  const { t } = useTranslation();
  const pages = usePages();
  const hostActions = useHostActions();
  const paletteEntries = usePaletteEntries();
  const paletteGroups = usePaletteGroups();
  const { has } = usePermissions();
  const plugins = useInstalledPlugins();
  const [groupItems, setGroupItems] = useState<
    Record<string, PaletteItemDef[]>
  >({});
  const needle = query.trim().toLowerCase();
  const searching = needle.length > 0;
  const more = useFindMore(searching);

  // Snippets and other plugin lists load the first time someone searches.
  useEffect(() => {
    if (!searching) return;
    let cancelled = false;
    for (const group of paletteGroups) {
      void loadPaletteGroup(group).then((items) => {
        if (!cancelled)
          setGroupItems((prev) => ({ ...prev, [group.id]: items }));
      });
    }
    return () => {
      cancelled = true;
    };
  }, [searching, paletteGroups]);

  const hosts = useShell((shell) => shell.hosts);
  const isAdmin = useShell((shell) => shell.isAdmin);
  const callbacks = useShell((shell) => shell.callbacks);
  const tabs = useShell((shell) => ({
    open: shell.tabs.open,
    openSingleton: shell.tabs.openSingleton,
    connectHost: shell.tabs.connectHost,
    reopenClosed: shell.tabs.reopenClosed,
  }));
  // Only read what can change often when a list shows it.
  const target = useShell((shell) =>
    searching || withHosts ? shell.tabs.targetTerminal : undefined,
  );
  const readShell = useShellReader();
  const closed = useClosedTabs();
  const lockOn = useAppLock()?.on === true;
  const [recent, setRecent] = useState<RecentActivityItem[]>([]);
  useEffect(() => {
    if (!withHosts) return;
    let live = true;
    void getRecentActivity(5)
      .then((items) => {
        if (live) setRecent(items);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [withHosts]);

  return useMemo(
    () =>
      findSections({
        query,
        needle,
        searching,
        withHosts,
        t,
        hosts,
        isAdmin,
        callbacks,
        tabs,
        openTabs: () => readShell()?.tabs,
        target,
        closed,
        recent,
        lockOn,
        pages,
        hostActions,
        paletteEntries,
        paletteGroups,
        groupItems,
        has,
        plugins,
        more,
      }),
    [
      query,
      needle,
      searching,
      withHosts,
      t,
      hosts,
      isAdmin,
      callbacks,
      tabs,
      readShell,
      target,
      closed,
      recent,
      lockOn,
      pages,
      hostActions,
      paletteEntries,
      paletteGroups,
      groupItems,
      has,
      plugins,
      more,
    ],
  );
}
