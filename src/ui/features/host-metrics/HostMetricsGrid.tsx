import { useMemo, type ReactNode } from "react";
import { CardGrid } from "@/components/card-grid";
import { appendTile, type TileSlot } from "@/components/tile-grid";
import { type GridCardCatalogEntry } from "@/components/card-grid/types";
import { useTranslation } from "@/app-api";
import { CardSettingsView } from "./card-settings";
import {
  clampColumns,
  columnsFromSpan,
  placeSlots,
  slotsFromBoxes,
  type PlacedSlot,
} from "./grid-layout";
import {
  GRID_COLUMNS,
  type HostMetricsCardId,
  type HostMetricsLayout,
} from "../../../types/host-metrics/host-metrics.js";

type Slot = HostMetricsLayout["slots"][number];

// Cards keep their own log and chart rules when the grid pins their height.
const styles = `
.tg-card[data-fixed-height="true"] > .tg-content > div > div:last-child {
  max-height: none !important;
  overflow: auto;
}
.tg-card[data-fixed-height="true"] [data-host-metrics-log] {
  max-height: none;
  min-height: 0;
  flex: 1 1 0%;
}
.tg-card[data-fixed-height="true"] > .tg-content > div > div:last-child:has(> [data-host-metrics-log]) {
  display: flex;
  flex-direction: column;
}
.tg-card[data-fixed-height="true"] > .tg-content > div > div:last-child:has(> [data-host-metrics-log]) > :not([data-host-metrics-log]) {
  flex-shrink: 0;
}
`;

const toTiles = (slots: PlacedSlot[]): TileSlot[] =>
  slots.map((slot) => ({
    id: slot.id,
    x: slot.x,
    y: slot.y,
    w: slot.w,
    h: slot.height ?? null,
  }));

/**
 * Host Metrics cards on the shared card grid. The saved layout keeps its own
 * fields (order, colSpan, card settings) for older clients, so this only
 * maps positions in and out.
 */
export function HostMetricsGrid({
  layout,
  editMode,
  renderCard,
  cardCatalog,
  cardLabel,
  onChange,
}: {
  layout: HostMetricsLayout;
  editMode: boolean;
  renderCard: (id: string) => ReactNode;
  cardCatalog: GridCardCatalogEntry[];
  cardLabel: (id: string) => string;
  onChange: (layout: HostMetricsLayout) => void;
}) {
  const { t } = useTranslation();
  const placed = useMemo(() => placeSlots(layout), [layout]);
  const tiles = useMemo(() => toTiles(placed), [placed]);

  const save = (next: TileSlot[], extra?: Slot) => {
    const byId = new Map(placed.map((slot) => [slot.id, slot]));
    const kept: PlacedSlot[] = [];
    for (const tile of next) {
      const slot = byId.get(tile.id as HostMetricsCardId) ?? extra;
      if (!slot) continue;
      kept.push({
        ...slot,
        id: tile.id as HostMetricsCardId,
        x: tile.x,
        y: tile.y,
        w: tile.w,
        height: tile.h ?? null,
      } as PlacedSlot);
    }
    onChange({
      columns: layout.columns,
      slots: slotsFromBoxes(
        kept,
        kept.map((slot) => ({
          id: slot.id,
          x: slot.x,
          y: slot.y,
          w: slot.w,
          h: 0,
        })),
      ),
    });
  };

  const add = (entry: GridCardCatalogEntry) => {
    const colSpan = entry.defaultColSpan ?? 1;
    const fresh: Slot = {
      id: entry.id as HostMetricsCardId,
      order: placed.length,
      colSpan,
      height: entry.defaultHeight ?? null,
    };
    save(
      appendTile(tiles, {
        id: entry.id,
        w: columnsFromSpan(colSpan, layout.columns),
        h: entry.defaultHeight ?? null,
      }),
      fresh,
    );
  };

  const saveSettings = (id: string, patch: Partial<Slot>) => {
    const next = placed.map((slot) => {
      if (slot.id !== id) return slot;
      const w = clampColumns(patch.w ?? slot.w);
      return {
        ...slot,
        ...patch,
        w,
        x: Math.min(slot.x, GRID_COLUMNS - w),
        y: slot.y,
      };
    });
    onChange({
      columns: layout.columns,
      slots: slotsFromBoxes(
        next,
        next.map((slot) => ({
          id: slot.id,
          x: slot.x,
          y: slot.y,
          w: slot.w,
          h: 0,
        })),
      ),
    });
  };

  const present = new Set<string>(placed.map((slot) => slot.id));
  const group = t("hostMetrics.grid.cards");
  const entries = cardCatalog.map((entry) => ({
    id: entry.id,
    title: entry.label,
    description: entry.description,
    group,
    kind: "chart" as const,
    placed: present.has(entry.id),
  }));

  return (
    <CardGrid
      slots={tiles}
      editMode={editMode}
      renderCard={renderCard}
      cardLabel={cardLabel}
      onChange={(next) => save(next)}
      pickerEntries={entries}
      onAdd={(entry) => {
        const found = cardCatalog.find((card) => card.id === entry.id);
        if (found) add(found);
      }}
      renderSettings={(id, close) => {
        const slot = placed.find((item) => item.id === id);
        if (!slot) return null;
        return (
          <CardSettingsView
            id={slot.id}
            label={cardLabel(slot.id)}
            slot={slot}
            renderedHeight={slot.height ?? 160}
            onSave={(patch) => saveSettings(slot.id, patch)}
            onClose={close}
          />
        );
      }}
      minHeight={80}
      empty={t("hostMetrics.grid.empty")}
      addLabel={t("hostMetrics.grid.addCard")}
      styles={styles}
    />
  );
}
