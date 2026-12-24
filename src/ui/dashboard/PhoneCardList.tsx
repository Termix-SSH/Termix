import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import type { CardPickerEntry } from "@/components/card-grid/CardPicker";
import { type TileSlot } from "@/components/card-grid/layout";
import { SectionHeading } from "@/components/form-row";
import { RowButton } from "@/components/list";
import { moveCard, readingOrder } from "@/dashboard/card-order";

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
  entries: CardPickerEntry[];
  onAdd: (entry: CardPickerEntry) => void;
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
