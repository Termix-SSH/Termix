import { useState, type ReactNode, type Ref } from "react";
import { useTranslation } from "react-i18next";
import { AddButton } from "@/components/button";
import { cn } from "@/lib/utils";
import { GridCanvas } from "./grid";
import { lazyPart } from "@/lib/lazy-part";
import type { CardPickerEntry } from "./CardPicker";
import type { TileSlot } from "./layout";

const CardPicker = lazyPart(() =>
  import("./CardPicker").then((m) => m.CardPicker),
);

interface CardGridProps {
  slots: TileSlot[];
  editMode: boolean;
  renderCard: (id: string) => ReactNode;
  cardLabel: (id: string) => string;
  /** A move, resize or removal. */
  onChange: (slots: TileSlot[]) => void;
  /** What the picker lists while editing. Without it there is no picker. */
  pickerEntries?: CardPickerEntry[];
  onAdd?: (entry: CardPickerEntry) => void;
  /** Draws the settings pane for a card; without it cards have no settings button. */
  renderSettings?: (id: string, close: () => void) => ReactNode;
  /** Shown while editing an empty grid. */
  empty?: ReactNode;
  /** Text of the button that brings a closed picker back. */
  addLabel?: string;
  minHeight?: number;
  /** Extra CSS, for cards that need their own rules at a pinned height. */
  styles?: string;
  /** The scrolled area, for pages that size cards to the view. */
  scrollRef?: Ref<HTMLDivElement>;
  className?: string;
}

/**
 * The one card grid: drag and resize cards on the 12 column grid, add them
 * from a list that runs the full height beside it and edit one card's
 * settings in a pane. The grid scrolls on its own, so the list stays put.
 * Each page keeps its own saved layout format and maps it to tiles.
 */
export function CardGrid({
  slots,
  editMode,
  renderCard,
  cardLabel,
  onChange,
  pickerEntries,
  onAdd,
  renderSettings,
  empty,
  addLabel,
  minHeight,
  styles,
  scrollRef,
  className,
}: CardGridProps) {
  const { t } = useTranslation();
  const [settingsFor, setSettingsFor] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(true);
  const hasPicker = !!pickerEntries && !!onAdd;
  const settingsId =
    settingsFor && slots.some((slot) => slot.id === settingsFor)
      ? settingsFor
      : null;

  return (
    <div
      data-slot="card-grid"
      className={cn("flex min-h-0 min-w-0 flex-1", className)}
    >
      {styles && <style>{styles}</style>}
      <div
        ref={scrollRef}
        className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto p-3"
      >
        <GridCanvas
          slots={slots}
          editMode={editMode}
          renderTile={renderCard}
          tileLabel={cardLabel}
          onChange={onChange}
          onSettings={renderSettings ? setSettingsFor : undefined}
          minHeight={minHeight}
          empty={empty}
        />
        {editMode && hasPicker && !pickerOpen && (
          <AddButton
            className="mt-3"
            label={addLabel ?? t("tileGrid.addTiles")}
            onClick={() => setPickerOpen(true)}
          />
        )}
      </div>
      {editMode && hasPicker && pickerOpen && (
        <CardPicker
          entries={pickerEntries}
          onAdd={onAdd}
          onClose={() => setPickerOpen(false)}
        />
      )}
      {editMode &&
        settingsId &&
        renderSettings?.(settingsId, () => setSettingsFor(null))}
    </div>
  );
}
