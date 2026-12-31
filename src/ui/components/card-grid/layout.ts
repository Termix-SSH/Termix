/**
 * A tile on a 12 column grid. x and w are columns, y is unscaled px from the
 * top (the grid settles it), h is a fixed height in unscaled px or null for
 * the tile's natural height.
 */
export interface TileSlot {
  id: string;
  x: number;
  y: number;
  w: number;
  h?: number | null;
  /** In one column the tile grows to fit its content, h is only a minimum. */
  grow?: boolean;
}

/** A tile with a resolved height, as the grid draws it. */
export interface TileBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export const TILE_COLUMNS = 12;
/** Space between cards, unscaled px. Each card draws its own box. */
export const CARD_GAP = 12;
export const MIN_TILE_COLUMNS = 2;
export const MIN_TILE_HEIGHT = 48;
export const MAX_TILE_HEIGHT = 10000;
/** y given to a new tile so it settles under everything else. */
export const BOTTOM = 1_000_000;

export const clampTileColumns = (w: number, min = MIN_TILE_COLUMNS) =>
  Math.max(min, Math.min(TILE_COLUMNS, Math.round(w) || min));

const overlapsX = (a: TileBox, b: TileBox) =>
  a.x < b.x + b.w && b.x < a.x + a.w;

/**
 * Settles tiles top to bottom in (y, x) order. Each tile sits right under the
 * lowest tile placed before it in the columns it covers. Tiles never move
 * sideways and never jump above a tile that came before them.
 */
export function settleTiles(boxes: TileBox[], gap = 0): TileBox[] {
  const order = [...boxes].sort(
    (a, b) => a.y - b.y || a.x - b.x || (a.id < b.id ? -1 : 1),
  );
  const placed: TileBox[] = [];
  for (const box of order) {
    const y = placed.reduce(
      (top, p) => (overlapsX(p, box) ? Math.max(top, p.y + p.h + gap) : top),
      0,
    );
    placed.push({ ...box, y });
  }
  return placed;
}

export function tileBoxes(
  slots: TileSlot[],
  heights: Record<string, number>,
  fallback = 160,
): TileBox[] {
  return slots.map((slot) => ({
    id: slot.id,
    x: slot.x,
    y: slot.y,
    w: slot.w,
    h: slot.h ?? heights[slot.id] ?? fallback,
  }));
}

/**
 * The grid on a middle width screen, where a quarter of the row is too
 * narrow to read: cards up to half a row take half, wider ones the whole row, in
 * reading order, and the last card of a row fills what is left.
 */
export function flowTiles(boxes: TileBox[], gap = 0): TileBox[] {
  const order = [...boxes].sort(
    (a, b) => a.y - b.y || a.x - b.x || (a.id < b.id ? -1 : 1),
  );
  const half = TILE_COLUMNS / 2;
  const rows: TileBox[][] = [];
  let row: TileBox[] = [];
  let used = 0;
  for (const box of order) {
    const w = box.w <= half ? half : TILE_COLUMNS;
    if (used + w > TILE_COLUMNS) {
      rows.push(row);
      row = [];
      used = 0;
    }
    row.push({ ...box, x: used, w });
    used += w;
  }
  if (row.length) rows.push(row);
  const out: TileBox[] = [];
  let top = 0;
  for (const line of rows) {
    const last = line[line.length - 1];
    last.w = TILE_COLUMNS - last.x;
    for (const box of line) out.push({ ...box, y: top });
    top += Math.max(...line.map((box) => box.h)) + gap;
  }
  return out;
}

export function tileBottom(boxes: TileBox[], gap = 0) {
  return boxes.reduce((max, box) => Math.max(max, box.y + box.h + gap), 0);
}

/** Drops broken entries and duplicates and keeps every tile inside the grid. */
export function sanitizeTiles(
  value: unknown,
  min = MIN_TILE_COLUMNS,
): TileSlot[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: TileSlot[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const slot = raw as Record<string, unknown>;
    const id = typeof slot.id === "string" ? slot.id : "";
    if (!id || id.length > 300 || seen.has(id)) continue;
    seen.add(id);
    const w = clampTileColumns(Number(slot.w), min);
    const x = Math.max(
      0,
      Math.min(TILE_COLUMNS - w, Math.round(Number(slot.x)) || 0),
    );
    const y = Math.max(0, Number(slot.y) || 0);
    const h =
      slot.h == null || !Number.isFinite(Number(slot.h))
        ? null
        : Math.max(
            MIN_TILE_HEIGHT,
            Math.min(MAX_TILE_HEIGHT, Math.round(Number(slot.h))),
          );
    out.push({ id, x, y, w, h });
  }
  return out.slice(0, 200);
}

/** Adds a tile at the bottom, at the left. */
export function appendTile(
  slots: TileSlot[],
  tile: { id: string; w?: number; h?: number | null },
): TileSlot[] {
  if (slots.some((slot) => slot.id === tile.id)) return slots;
  return [
    ...slots,
    {
      id: tile.id,
      x: 0,
      y: BOTTOM,
      w: clampTileColumns(tile.w ?? 4),
      h: tile.h ?? null,
    },
  ];
}

/** Writes settled positions back, in reading order. */
export function tilesFromBoxes(
  slots: TileSlot[],
  boxes: TileBox[],
): TileSlot[] {
  const byId = new Map(boxes.map((box) => [box.id, box]));
  return slots
    .map((slot) => {
      const box = byId.get(slot.id);
      return box ? { ...slot, x: box.x, y: Math.round(box.y), w: box.w } : slot;
    })
    .sort((a, b) => a.y - b.y || a.x - b.x);
}

// Readers for the shapes older grids saved. Stored formats stay as they
// were, since older desktop and phone apps still read them; these move them
// to tiles once, when a layout is read.

/** A box on the old free Homepage canvas, in px. Version 2 saved tiles. */
export interface CanvasEntry {
  itemId: number;
  x: number;
  y: number;
  w: number;
  h?: number | null;
}

/** Canvas width that fills all 12 columns when an old layout is moved over. */
const CANVAS_WIDTH = 1200;
const COLUMN_PX = CANVAS_WIDTH / TILE_COLUMNS;
/** A folder was a box behind other widgets. On the grid it is a heading. */
export const FOLDER_HEIGHT = 36;

/** Columns for a width in old canvas px. */
export function columnsFor(pixels: number): number {
  return clampTileColumns(pixels / COLUMN_PX);
}

/** Turns free canvas positions in pixels into columns, top row first. */
export function gridFromCanvas(
  entries: CanvasEntry[],
  isFolder: (itemId: number) => boolean,
): TileSlot[] {
  if (entries.length === 0) return [];
  const left = Math.min(...entries.map((entry) => entry.x));
  const top = Math.min(...entries.map((entry) => entry.y));
  const right = Math.max(...entries.map((entry) => entry.x + entry.w));
  const scale = TILE_COLUMNS / Math.max(right - left, CANVAS_WIDTH);
  const ordered = [...entries].sort((a, b) => a.y - b.y || a.x - b.x);
  return ordered.map((entry) => {
    const w = clampTileColumns(entry.w * scale);
    return {
      id: String(entry.itemId),
      x: Math.min(TILE_COLUMNS - w, Math.round((entry.x - left) * scale)),
      y: entry.y - top,
      w,
      h: isFolder(entry.itemId) ? FOLDER_HEIGHT : (entry.h ?? null),
    };
  });
}

/**
 * The saved Homepage slots for these items: version 2 is already tiles,
 * version 1 is the free canvas. New items go at the bottom.
 */
export function slotsForItems(
  layout: { version?: number; entries?: CanvasEntry[] } | null | undefined,
  itemIds: number[],
  sizeOf: (itemId: number) => { w: number; h: number },
  isFolder: (itemId: number) => boolean,
): TileSlot[] {
  const entries = layout?.entries ?? [];
  const known = new Set(itemIds);
  const saved = entries.filter((entry) => known.has(entry.itemId));
  let slots =
    layout?.version === 2
      ? sanitizeTiles(
          saved.map((entry) => ({ ...entry, id: String(entry.itemId) })),
        )
      : gridFromCanvas(saved, isFolder);
  for (const id of itemIds) {
    const size = sizeOf(id);
    slots = appendTile(slots, {
      id: String(id),
      w: columnsFor(size.w),
      h: size.h,
    });
  }
  return slots;
}

/**
 * A Host Metrics slot. Old layouts only have an order and a column span (or a
 * px width); newer ones add x, y and w. Other fields ride along.
 */
export interface MetricsSlot {
  id: string;
  order: number;
  colSpan: number;
  height?: number | null;
  width?: number | null;
  x?: number;
  y?: number;
  w?: number;
}

export type PlacedSlot<S extends MetricsSlot = MetricsSlot> = S & {
  x: number;
  y: number;
  w: number;
};

const METRICS_GAP = 12;
// Legacy pixel widths were saved against a grid this wide.
const LEGACY_GRID_WIDTH = 1400;

export const clampColumns = (w: number) => clampTileColumns(w);

/** Columns for an old span of `columns` equal columns. */
export function columnsFromSpan(colSpan: number, columns: number) {
  const count = Math.max(1, Math.min(4, Math.round(columns) || 3));
  return clampColumns((Math.min(colSpan, count) * TILE_COLUMNS) / count);
}

function legacyColumns(slot: MetricsSlot, columns: number) {
  if (slot.width != null)
    return clampColumns(
      ((slot.width + METRICS_GAP) / (LEGACY_GRID_WIDTH + METRICS_GAP)) *
        TILE_COLUMNS,
    );
  return columnsFromSpan(slot.colSpan, columns);
}

/**
 * Gives every Host Metrics slot a grid position. Older layouts only have an
 * order and a width, so those flow left to right into rows below the placed
 * cards.
 */
export function placeSlots<S extends MetricsSlot>(layout: {
  columns: number;
  slots: S[];
}): PlacedSlot<S>[] {
  const placed: PlacedSlot<S>[] = [];
  const loose: S[] = [];
  for (const slot of layout.slots) {
    if (slot.x != null && slot.y != null && slot.w != null) {
      const w = clampColumns(slot.w);
      placed.push({
        ...slot,
        w,
        x: Math.min(slot.x, TILE_COLUMNS - w),
        y: slot.y,
      });
    } else loose.push(slot);
  }
  let row = placed.reduce((max, slot) => Math.max(max, slot.y + 1), 0);
  let x = 0;
  for (const slot of [...loose].sort((a, b) => a.order - b.order)) {
    const w = legacyColumns(slot, layout.columns);
    if (x + w > TILE_COLUMNS) {
      x = 0;
      row++;
    }
    placed.push({ ...slot, x, y: row, w });
    x += w;
  }
  return placed;
}

/**
 * Writes positions back into Host Metrics slots in reading order, keeping
 * order and colSpan for older clients and dropping the old px width.
 */
export function slotsFromPlaced<S extends MetricsSlot>(
  slots: PlacedSlot<S>[],
): S[] {
  return [...slots]
    .map((slot) => {
      const { width: _legacy, ...rest } = slot;
      return { ...rest, y: Math.round(slot.y) };
    })
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .map(
      (slot, order) =>
        ({
          ...slot,
          order,
          colSpan: Math.max(
            1,
            Math.min(3, Math.round(slot.w / (TILE_COLUMNS / 3))),
          ),
        }) as unknown as S,
    );
}
