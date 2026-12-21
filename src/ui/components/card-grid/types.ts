/**
 * Shared types for the CardGridCanvas: a content-agnostic, N-column masonry of
 * movable, variable-width, resizable tiles. The dashboard and Host Metrics both
 * describe their layout with these primitives.
 */

export type GridColSpan = 1 | 2 | 3;

/** Catalog entry describing an addable card, used by the edit-mode Add tray. */
export interface GridCardCatalogEntry {
  id: string;
  label: string;
  description?: string;
  defaultColSpan?: GridColSpan;
  defaultHeight?: number | null;
}
