import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { TileGrid } from "@/components/tile-grid/TileGrid";
import {
  TilePicker,
  type TilePickerEntry,
} from "@/components/tile-grid/TilePicker";
import type { TileSlot } from "@/components/tile-grid/layout";

export interface CardGridProps {
  slots: TileSlot[];
  editMode: boolean;
  renderCard: (id: string) => ReactNode;
  cardLabel: (id: string) => string;
  /** A move, resize or removal. */
  onChange: (slots: TileSlot[]) => void;
  /** What the picker lists while editing. Without it there is no picker. */
  pickerEntries?: TilePickerEntry[];
  onAdd?: (entry: TilePickerEntry) => void;
  /** Draws the settings pane for a card; without it cards have no settings button. */
  renderSettings?: (id: string, close: () => void) => ReactNode;
  /** Shown while editing an empty grid. */
  empty?: ReactNode;
  /** Text of the button that brings a closed picker back. */
  addLabel?: string;
  minHeight?: number;
  gap?: number;
  /** Extra CSS, for cards that need their own rules at a pinned height. */
  styles?: string;
  className?: string;
}

/**
 * The card grid core pages share: drag and resize cards on the 12 column tile
 * grid, add them from a picker beside it and edit one card's settings in a
 * pane. Each page keeps its own saved layout format and maps it to tiles.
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
  gap,
  styles,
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
    <div className={className ?? "flex min-h-0 gap-0"}>
      {styles && <style>{styles}</style>}
      <div className="min-w-0 flex-1">
        <TileGrid
          slots={slots}
          editMode={editMode}
          renderTile={renderCard}
          tileLabel={cardLabel}
          onChange={onChange}
          onSettings={renderSettings ? setSettingsFor : undefined}
          minHeight={minHeight}
          gap={gap}
          empty={empty}
        />
        {editMode && hasPicker && !pickerOpen && (
          <button
            type="button"
            onClick={() => setPickerOpen(true)}
            className="mt-3 border border-dashed border-border px-2.5 py-1 text-xs text-muted-foreground hover:text-foreground"
          >
            {addLabel ?? t("tileGrid.addTiles")}
          </button>
        )}
      </div>
      {editMode && hasPicker && pickerOpen && (
        <TilePicker
          className="sticky top-0 max-h-[80vh]"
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
