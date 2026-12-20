import {
  BOTTOM,
  TILE_COLUMNS,
  type TileSlot,
} from "@/components/card-grid/layout";
import {
  decodeOverviewLine,
  encodeOverviewLine,
  type OverviewLayouts,
} from "@/types/overview-layout";

/** Card ids of the Overview's own cards. Tiles from features are `tile:<actionId>`. */
export const CORE_OVERVIEW_CARDS = [
  "status",
  "details",
  "tools",
  "activity",
  "notes",
  "containers",
] as const;

export const tileCardId = (actionId: string) => `tile:${actionId}`;

/** What a new user sees, in this order, on hosts that have each card. */
export const DEFAULT_OVERVIEW = [
  "status",
  "details",
  "tools",
  tileCardId("host-metrics.cpu"),
  tileCardId("host-metrics.memory"),
  tileCardId("host-metrics.disk"),
  tileCardId("host-metrics.network"),
  "activity",
  "notes",
  "containers",
];

/** Tiles left out of the default; they stay in the add list. */
const NOT_BY_DEFAULT = new Set(
  [
    "swap",
    "uptime",
    "system",
    "processes",
    "ports",
    "temperature",
    "login_stats",
  ].map((id) => tileCardId(`host-metrics.${id}`)),
);

const SIZES: Record<string, { w: number; h: number }> = {
  status: { w: 4, h: 200 },
  details: { w: 4, h: 200 },
  tools: { w: 4, h: 200 },
  activity: { w: 6, h: 300 },
  notes: { w: 3, h: 300 },
  containers: { w: 3, h: 300 },
};

export function overviewCardSize(id: string): { w: number; h: number } {
  if (SIZES[id]) return SIZES[id];
  if (id.startsWith("tile:host-metrics.")) {
    return NOT_BY_DEFAULT.has(id) ? { w: 4, h: 300 } : { w: 3, h: 180 };
  }
  return { w: 4, h: 300 };
}

const ROW_GAP = 12;

/**
 * Packs cards left to right in rows. The last card of a row grows to the
 * row's end, so a host missing a card shows no hole.
 */
export function packCards(ids: string[]): TileSlot[] {
  const rows: TileSlot[][] = [];
  let row: TileSlot[] = [];
  let x = 0;
  for (const id of ids) {
    const size = overviewCardSize(id);
    if (x + size.w > TILE_COLUMNS && row.length) {
      rows.push(row);
      row = [];
      x = 0;
    }
    row.push({ id, x, y: 0, w: size.w, h: size.h });
    x += size.w;
  }
  if (row.length) rows.push(row);
  let top = 0;
  const out: TileSlot[] = [];
  for (const cards of rows) {
    const last = cards[cards.length - 1];
    last.w = TILE_COLUMNS - last.x;
    const height = Math.max(...cards.map((card) => card.h ?? 0));
    for (const card of cards) out.push({ ...card, y: top });
    top += height + ROW_GAP;
  }
  return out;
}

/** The default for a host that has these cards. */
export function defaultOverview(available: string[]): TileSlot[] {
  const extra = available.filter(
    (id) => !DEFAULT_OVERVIEW.includes(id) && !NOT_BY_DEFAULT.has(id),
  );
  return packCards([
    ...DEFAULT_OVERVIEW.filter((id) => available.includes(id)),
    ...extra,
  ]);
}

export function decodeSlots(lines: string[] | undefined): TileSlot[] | null {
  if (!lines) return null;
  const out: TileSlot[] = [];
  for (const line of lines) {
    const card = decodeOverviewLine(line);
    if (card && !out.some((slot) => slot.id === card.id)) out.push(card);
  }
  return out;
}

export function encodeSlots(slots: TileSlot[]): string[] {
  return slots.map((slot) =>
    encodeOverviewLine({
      id: slot.id,
      x: slot.x,
      y: slot.y,
      w: slot.w,
      h: slot.h ?? overviewCardSize(slot.id).h,
    }),
  );
}

export interface ResolvedOverview {
  /** The cards this host shows. */
  slots: TileSlot[];
  /** The host has its own layout (Only this host is on). */
  own: boolean;
  /** Nothing was saved, so this is the default. */
  isDefault: boolean;
}

/** The layout a host shows: its own, else the shared one, else the default. */
export function resolveOverview(
  saved: OverviewLayouts | undefined,
  hostId: string,
  available: string[],
): ResolvedOverview {
  const own = decodeSlots(saved?.hosts?.[hostId]);
  const base = own ?? decodeSlots(saved?.layout);
  if (!base)
    return { slots: defaultOverview(available), own: false, isDefault: true };
  return {
    slots: base.filter((slot) => available.includes(slot.id)),
    own: !!own,
    isDefault: false,
  };
}

function withHosts(
  saved: OverviewLayouts | undefined,
  hosts: Record<string, string[]>,
): OverviewLayouts | undefined {
  const next: OverviewLayouts = { ...saved };
  if (Object.keys(hosts).length) next.hosts = hosts;
  else delete next.hosts;
  return next.layout || next.hosts ? next : undefined;
}

/**
 * Saves the cards a host now shows. With Only this host on only that host
 * changes. Otherwise the shared layout changes and keeps the cards this host
 * does not have, so other hosts lose nothing.
 */
export function saveOverview(
  saved: OverviewLayouts | undefined,
  hostId: string,
  available: string[],
  shown: TileSlot[],
): OverviewLayouts | undefined {
  if (saved?.hosts?.[hostId]) {
    return withHosts(saved, { ...saved.hosts, [hostId]: encodeSlots(shown) });
  }
  const base = decodeSlots(saved?.layout);
  const kept = base
    ? base.filter((slot) => !available.includes(slot.id))
    : DEFAULT_OVERVIEW.filter((id) => !available.includes(id)).map(
        (id, index) => ({
          id,
          ...overviewCardSize(id),
          x: 0,
          y: BOTTOM + index,
        }),
      );
  return { ...saved, layout: encodeSlots([...shown, ...kept]) };
}

/** Turns Only this host on (starting from what it shows) or off. */
export function setOwnOverview(
  saved: OverviewLayouts | undefined,
  hostId: string,
  on: boolean,
  shown: TileSlot[],
): OverviewLayouts | undefined {
  const hosts = { ...saved?.hosts };
  if (on) hosts[hostId] = encodeSlots(shown);
  else delete hosts[hostId];
  return withHosts(saved, hosts);
}

/** Back to the default: the host's own layout, or the shared one. */
export function resetOverview(
  saved: OverviewLayouts | undefined,
  hostId: string,
  available: string[],
): OverviewLayouts | undefined {
  if (saved?.hosts?.[hostId]) {
    return withHosts(saved, {
      ...saved.hosts,
      [hostId]: encodeSlots(defaultOverview(available)),
    });
  }
  const next: OverviewLayouts = { ...saved };
  delete next.layout;
  return next.hosts ? next : undefined;
}
