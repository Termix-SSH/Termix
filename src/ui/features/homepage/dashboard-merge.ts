import { BOTTOM, type TileSlot } from "@/components/tile-grid/layout";
import type { CanvasWidget, HomepageLayoutData } from "./types";
import { slotsForItems } from "./grid-layout";

/** A Homepage widget on the dashboard grid. Its key holds the item id. */
export const HOMEPAGE_CARD = "homepage_item";

/** Dashboard cards that only showed the Homepage, now on the grid itself. */
export const RETIRED_CARDS = new Set(["homepage_preview"]);

/** Height counted for a card that sizes itself, when finding the bottom. */
const MEASURED_HEIGHT = 360;

/** The dashboard's saved card, as far as the merge needs it. */
export interface DashboardCard {
  key: string;
  id: string;
  x: number;
  y: number;
  w: number;
  h: number | null;
}

export function homepageCardKey(itemId: number): string {
  return `hp_${itemId}`;
}

export function homepageItemId(card: { id: string; key: string }) {
  if (card.id !== HOMEPAGE_CARD || !card.key.startsWith("hp_")) return null;
  const id = Number(card.key.slice(3));
  return Number.isInteger(id) && id > 0 ? id : null;
}

export function homepageCard(slot: TileSlot): DashboardCard {
  return {
    key: homepageCardKey(Number(slot.id)),
    id: HOMEPAGE_CARD,
    x: slot.x,
    y: slot.y,
    w: slot.w,
    h: slot.h ?? null,
  };
}

function bottomOf(cards: DashboardCard[]): number {
  let bottom = 0;
  for (const card of cards) {
    if (card.y >= BOTTOM) continue;
    bottom = Math.max(bottom, card.y + (card.h ?? MEASURED_HEIGHT));
  }
  return bottom;
}

/**
 * The dashboard with every Homepage widget on it. Widgets it does not hold
 * yet go under the dashboard's own cards, kept where the Homepage had them.
 * Cards for widgets that are gone, and the old preview card, are dropped.
 * Returns the same array when nothing changes.
 */
export function placeHomepageItems<T extends DashboardCard>(
  cards: T[],
  items: CanvasWidget[],
  layout: HomepageLayoutData | null | undefined,
  sizeOf: (widget: CanvasWidget) => { w: number; h: number },
): T[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  const kept = cards.filter((card) => {
    if (RETIRED_CARDS.has(card.id)) return false;
    if (card.id !== HOMEPAGE_CARD) return true;
    const id = homepageItemId(card);
    return id !== null && byId.has(id);
  });
  const placed = new Set(kept.map(homepageItemId));
  const missing = items.filter((item) => !placed.has(item.id));
  if (missing.length === 0 && kept.length === cards.length) return cards;
  if (missing.length === 0) return kept;

  const top = bottomOf(kept);
  const slots = slotsForItems(
    layout,
    missing.map((item) => item.id),
    (id) => sizeOf(byId.get(id)!),
    (id) => byId.get(id)?.typeId === "folder",
  );
  return [
    ...kept,
    ...slots.map(
      (slot) =>
        homepageCard({
          ...slot,
          y: slot.y >= BOTTOM ? slot.y : slot.y + top,
        }) as T,
    ),
  ];
}

/**
 * Where the widgets sit, in the Homepage's own format, so the phone app,
 * which still reads it, shows them in the same order.
 */
export function homepageLayoutFromCards(
  cards: DashboardCard[],
): HomepageLayoutData {
  const widgets = cards.filter((card) => homepageItemId(card) !== null);
  const settled = widgets.filter((card) => card.y < BOTTOM);
  const top = settled.length ? Math.min(...settled.map((card) => card.y)) : 0;
  return {
    version: 2,
    entries: widgets.map((card) => ({
      itemId: homepageItemId(card)!,
      x: card.x,
      y: card.y >= BOTTOM ? card.y : card.y - top,
      w: card.w,
      h: card.h,
    })),
  };
}
