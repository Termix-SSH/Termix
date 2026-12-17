import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import type { TilePickerEntry } from "@/components/tile-grid/TilePicker";
import {
  settleTiles,
  tileBoxes,
  type TileSlot,
} from "@/components/tile-grid/layout";
import { SectionHeading } from "@/components/form-row";
import { RowButton } from "@/components/list-row";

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

/**
 * Editing on a phone: the cards as a list with up, down and remove, and
 * the cards that can be added under it.
 */
export function PhoneCardList({
  slots,
  label,
  onChange,
  entries,
  onAdd,
}: {
  slots: TileSlot[];
  label: (id: string) => string;
  onChange: (slots: TileSlot[]) => void;
  entries: TilePickerEntry[];
  onAdd: (entry: TilePickerEntry) => void;
}) {
  const { t } = useTranslation();
  const order = readingOrder(slots);
  const addable = entries.filter((entry) => !entry.placed);
  return (
    <div className="flex flex-col gap-3" data-testid="dashboard-phone-edit">
      <div className="flex flex-col">
        {order.map((slot, index) => (
          <div
            key={slot.id}
            className="flex min-h-touch items-center gap-2 text-normal"
          >
            <span className="min-w-0 flex-1 truncate">{label(slot.id)}</span>
            <Button
              variant="ghost"
              disabled={index === 0}
              onClick={() => onChange(moveCard(slots, slot.id, -1))}
            >
              {t("dashboard.edit.up")}
            </Button>
            <Button
              variant="ghost"
              disabled={index === order.length - 1}
              onClick={() => onChange(moveCard(slots, slot.id, 1))}
            >
              {t("dashboard.edit.down")}
            </Button>
            <Button
              variant="ghost"
              className="text-error hover:text-error"
              onClick={() =>
                onChange(slots.filter((entry) => entry.id !== slot.id))
              }
            >
              {t("dashboard.edit.remove")}
            </Button>
          </div>
        ))}
      </div>
      {addable.length > 0 && (
        <div className="flex flex-col">
          <SectionHeading title={t("dashboard.edit.addCard")} />
          {addable.map((entry) => (
            <RowButton
              key={entry.id}
              onClick={() => onAdd(entry)}
              className="min-h-touch px-0"
            >
              <span className="min-w-0 flex-1 truncate">{entry.title}</span>
              <span className="min-w-0 truncate text-small text-fg-dim">
                {entry.group}
              </span>
            </RowButton>
          ))}
        </div>
      )}
    </div>
  );
}
