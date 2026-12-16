import { useEffect, useState } from "react";
import type { GridSize, PanelViewMode } from "@/components/panel-layout";
import type { PluginEntry, PluginKind } from "./plugin-model";

export interface Layout {
  view: PanelViewMode;
  columns: GridSize;
}

export function useStoredChoice<T extends string>(
  key: string,
  allowed: readonly T[],
  fallback: T,
) {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = localStorage.getItem(key);
      return allowed.includes(saved as T) ? (saved as T) : fallback;
    } catch {
      return fallback;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, value);
    } catch {
      // blocked storage just means the choice won't stick
    }
  }, [key, value]);
  return [value, setValue] as const;
}

export function stop(e: React.MouseEvent) {
  e.stopPropagation();
}

export interface Facets {
  kind: PluginKind | null;
  category: string | null;
  registry: string | null;
}

export const NO_FACETS: Facets = { kind: null, category: null, registry: null };

/** Rows that pass every facet but `skip`, so a group counts what picking it would show. */
export function applyFacets(
  rows: PluginEntry[],
  facets: Facets,
  skip?: keyof Facets,
): PluginEntry[] {
  return rows.filter(
    (p) =>
      (skip === "kind" || !facets.kind || p.kinds.includes(facets.kind)) &&
      (skip === "category" ||
        !facets.category ||
        p.category === facets.category) &&
      (skip === "registry" ||
        !facets.registry ||
        p.registryId === facets.registry),
  );
}

export function activeFacets(facets: Facets): number {
  return [facets.kind, facets.category, facets.registry].filter(Boolean).length;
}

export const PAGE_SIZES = ["24", "48", "96"] as const;

export type PageSize = (typeof PAGE_SIZES)[number];

/** A page number that goes back to 1 whenever what is listed changes. */
export function usePage(signature: string) {
  const [state, setState] = useState({ signature, page: 1 });
  const page = state.signature === signature ? state.page : 1;
  return [page, (next: number) => setState({ signature, page: next })] as const;
}
