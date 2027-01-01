import type React from "react";
import { useEffect, useMemo } from "react";
import type { Virtualizer } from "@tanstack/react-virtual";
import { resolveHostTabType } from "@/registry/host-connection-tabs";
import type { HostClickBehavior } from "@/types/host-sidebar-preferences";
import type { useHostSpeedSearch } from "./hooks/useHostSpeedSearch";
import type { OpenTab } from "./tree-context";
import {
  hostMatchesQuery,
  isFolder,
  ROOT_PARENT,
  slotKey,
  type VirtualRow,
} from "./visible-rows";

/** The rows the speed search found, and how its keys act on them. */
export function useSpeedMatches({
  search,
  enabled,
  rows,
  query,
  openFolders,
  list,
  virtualizer,
  focusKey,
  openTab,
  hostClickBehavior,
}: {
  search: ReturnType<typeof useHostSpeedSearch>;
  /** Off while the tree's keys mean something else. */
  enabled: boolean;
  rows: VirtualRow[];
  query: string;
  openFolders: Set<string>;
  list: React.RefObject<HTMLDivElement | null>;
  virtualizer: Virtualizer<HTMLDivElement, Element>;
  focusKey: (key: string) => void;
  openTab: OpenTab;
  hostClickBehavior: HostClickBehavior;
}) {
  const matches = useMemo(
    () =>
      rows
        .map((row, index) => ({ row, index }))
        .filter(
          ({ row }) => !isFolder(row.item) && hostMatchesQuery(row.item, query),
        ),
    [rows, query],
  );
  const active = matches[Math.min(search.index, matches.length - 1)];

  const open = (index: number) => {
    const host = matches[index]?.row.item;
    if (!host || isFolder(host)) return;
    const type = resolveHostTabType(host);
    if (type)
      openTab(host, type, { forceNewTab: hostClickBehavior === "newTab" });
  };
  const focus = () => {
    const row = active?.row;
    if (!row) {
      list.current?.focus();
      return;
    }
    // A closed folder hides the match again: use the folder then.
    const hidden =
      row.parentPath !== ROOT_PARENT && !openFolders.has(row.parentPath);
    focusKey(hidden ? `folder:${row.parentPath}` : slotKey(row));
  };

  const searching = search.open;
  useEffect(() => {
    if (searching) search.inputRef.current?.focus();
  }, [searching, search.inputRef]);
  const activeIndex = active?.index;
  useEffect(() => {
    if (searching && activeIndex !== undefined)
      virtualizer.scrollToIndex(activeIndex, { align: "auto" });
  }, [searching, activeIndex, query, virtualizer]);

  return {
    count: matches.length,
    activeIndex: searching ? activeIndex : undefined,
    boxProps: {
      onKeyDown: (event: React.KeyboardEvent) => {
        if (enabled) search.onKeyDown(event, matches.length, open, focus);
      },
      onBlur: (event: React.FocusEvent) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
          search.close();
      },
    },
  };
}
