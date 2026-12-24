import { tileBoxes, settleTiles, type TileSlot } from "@/components/card-grid";

/** Cards in the order a phone shows them, top to bottom. */
export function readingOrder(slots: TileSlot[]): TileSlot[] {
  return [...slots].sort((a, b) => a.y - b.y || a.x - b.x);
}

/**
 * Moves a card one place up or down by swapping its spot with the card
 * next to it, so the wide layout keeps both sizes.
 */
export function moveCard(
  slots: TileSlot[],
  id: string,
  by: -1 | 1,
): TileSlot[] {
  const order = readingOrder(slots);
  const at = order.findIndex((slot) => slot.id === id);
  const other = order[at + by];
  if (at < 0 || !other) return slots;
  const self = order[at];
  const swapped = slots.map((slot) => {
    const to = slot.id === self.id ? other : slot.id === other.id ? self : null;
    // A wide card moved to a narrow card's spot must still fit the row.
    return to ? { ...slot, x: Math.min(to.x, 12 - slot.w), y: to.y } : slot;
  });
  const settled = new Map(
    settleTiles(tileBoxes(swapped, {})).map((box) => [box.id, box.y]),
  );
  return swapped.map((slot) => ({
    ...slot,
    y: settled.get(slot.id) ?? slot.y,
  }));
}
