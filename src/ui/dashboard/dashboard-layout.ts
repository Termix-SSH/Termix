import { CARD_GAP, settleTiles } from "@/components/card-grid/layout";
/**
 * The dashboard layout as the user's saved UI preferences keep it, so it
 * follows them to every browser instead of living in one. Preferences hold
 * short strings, so each card is one "key|id|panel|order|height" line.
 */

export interface StoredSlot {
  key: string;
  id: string;
  panel: "main" | "side";
  order: number;
  height: number | null;
}

/** Plugin cards placed first on a dashboard nobody has arranged. */
export const AUTO_FIRST_CARDS = ["attention"];

export function encodeSlots(slots: StoredSlot[]): string[] {
  return slots
    .slice(0, 100)
    .map(
      (slot) =>
        `${slot.key}|${slot.id}|${slot.panel}|${slot.order}|${slot.height ?? ""}`,
    )
    .filter((line) => line.length <= 200);
}

export function decodeSlots(lines: unknown): StoredSlot[] | null {
  if (!Array.isArray(lines) || lines.length === 0) return null;
  const slots: StoredSlot[] = [];
  for (const line of lines) {
    if (typeof line !== "string") return null;
    const [key, id, panel, order, height] = line.split("|");
    if (!key || !id || (panel !== "main" && panel !== "side")) return null;
    const orderValue = Number(order);
    if (!Number.isFinite(orderValue)) return null;
    slots.push({
      key,
      id,
      panel,
      order: orderValue,
      height: height ? Number(height) || null : null,
    });
  }
  return slots;
}

/**
 * The layout someone who never arranged their dashboard sees: the built in
 * cards, with any first cards a plugin offers moved to the top.
 */
export function autoSlots<T extends StoredSlot>(
  base: T[],
  registered: string[],
): T[] {
  const first = AUTO_FIRST_CARDS.filter((id) => registered.includes(id));
  if (first.length === 0) return base;
  const shifted = base.map((slot) =>
    slot.panel === "main"
      ? { ...slot, order: slot.order + first.length }
      : slot,
  );
  return [
    ...first.map(
      (id, order) =>
        ({ key: `${id}_auto`, id, panel: "main", order, height: null }) as T,
    ),
    ...shifted,
  ];
}

/** A card on the dashboard's 12 column grid. */
export interface GridCard {
  key: string;
  id: string;
  x: number;
  y: number;
  w: number;
  h: number | null;
  /** The add list's name for a card placed from one of its entries. */
  title?: string;
  config?: Record<string, unknown>;
}

const MAIN_WIDTH = 8;
/** Height given to old cards that filled the rest of their column. */
const FILL_HEIGHT = 360;

/** The longest string the saved preferences take. */
const MAX_LINE = 200;

/** A card's line, leaving out what does not fit: the name, then the settings. */
function gridLine(card: GridCard): string {
  const place = [
    card.key,
    card.id,
    card.x,
    Math.round(card.y),
    card.w,
    card.h ?? "",
  ].join("|");
  const title = card.title ? encodeURIComponent(card.title) : "";
  const config =
    card.config && Object.keys(card.config).length > 0
      ? encodeURIComponent(JSON.stringify(card.config))
      : "";
  const fits = [
    `${place}|${title}|${config}`,
    `${place}||${config}`,
    `${place}|${title}|`,
  ].find((line) => line.length <= MAX_LINE);
  return fits ?? `${place}||`;
}

/**
 * One line per card, as preferences keep short strings:
 * "key|id|x|y|w|h|title|config" with title and config URI encoded.
 */
export function encodeGrid(cards: GridCard[]): string[] {
  return cards
    .slice(0, 100)
    .map(gridLine)
    .filter((line) => line.length <= MAX_LINE);
}

export function decodeGrid(lines: unknown): GridCard[] | null {
  if (!Array.isArray(lines)) return null;
  const cards: GridCard[] = [];
  for (const line of lines) {
    if (typeof line !== "string") return null;
    const [key, id, x, y, w, h, title, config] = line.split("|");
    if (!key || !id) return null;
    const nums = [x, y, w].map(Number);
    if (nums.some((n) => !Number.isFinite(n))) return null;
    let parsed: Record<string, unknown> | undefined;
    if (config) {
      try {
        const value = JSON.parse(decodeURIComponent(config));
        if (value && typeof value === "object" && !Array.isArray(value))
          parsed = value as Record<string, unknown>;
      } catch {
        /* a broken config is dropped, the card stays */
      }
    }
    let name: string | undefined;
    try {
      name = title ? decodeURIComponent(title) : undefined;
    } catch {
      /* a broken title is dropped, the card stays */
    }
    cards.push({
      key,
      id,
      x: nums[0],
      y: nums[1],
      w: nums[2],
      h: h ? Number(h) || null : null,
      ...(name ? { title: name } : {}),
      ...(parsed ? { config: parsed } : {}),
    });
  }
  return cards;
}

/**
 * Turns the old two column layout into grid cards: the main column on the
 * left two thirds, the side column on the right, in the same order.
 */
export function gridFromColumns(slots: StoredSlot[]): GridCard[] {
  const out: GridCard[] = [];
  for (const panel of ["main", "side"] as const) {
    let y = 0;
    for (const slot of slots
      .filter((entry) => entry.panel === panel)
      .sort((a, b) => a.order - b.order)) {
      const h = slot.height ?? FILL_HEIGHT;
      out.push({
        key: slot.key,
        id: slot.id,
        x: panel === "main" ? 0 : MAIN_WIDTH,
        y,
        w: panel === "main" ? MAIN_WIDTH : 12 - MAIN_WIDTH,
        h,
      });
      y += h;
    }
  }
  return out;
}

export function sameGrid(a: GridCard[], b: GridCard[]): boolean {
  return JSON.stringify(encodeGrid(a)) === JSON.stringify(encodeGrid(b));
}

/**
 * The grid the dashboard had before 27.1. Kept only to tell a layout that
 * was never arranged from one somebody made.
 */
export function legacyDefaultGrid(registered: string[]): GridCard[] {
  const first = AUTO_FIRST_CARDS.filter((id) => registered.includes(id));
  const cards: GridCard[] = [
    { key: "stats_bar_0", id: "stats_bar", x: 0, y: 0, w: 12, h: 76 },
  ];
  let y = 76;
  for (const id of first) {
    cards.push({ key: `${id}_auto`, id, x: 0, y, w: 8, h: 180 });
    y += 180;
  }
  const h = 440;
  cards.push(
    { key: "host_status_0", id: "host_status", x: 0, y, w: 8, h },
    {
      key: "recent_activity_0",
      id: "recent_activity",
      x: 8,
      y: 76,
      w: 4,
      h: h + y - 76,
    },
  );
  return cards;
}

/** Feature cards the default dashboard shows when their feature is on. */
const ALERTS_CARD = "alerts-inbox";
const LINKS_CARD = "service_links";

export const FLEET_HEIGHT = 150;
const ROW_HEIGHT = 360;
const LINKS_HEIGHT = 152;

/**
 * The dashboard someone who never arranged theirs sees: fleet numbers
 * across the top, then their hosts, alerts and recent activity side by
 * side, then their links. `room` is the height of the view: the middle row
 * grows to fill it, so the dashboard reaches the bottom of the screen.
 */
export function defaultGrid(
  registered: string[],
  room = 0,
  previous = false,
  fleetHeight = previous ? FLEET_HEIGHT : 104,
): GridCard[] {
  const has = (id: string) => registered.includes(id);
  const height = fleetHeight;
  const cards: GridCard[] = [
    { key: "fleet_0", id: "fleet", x: 0, y: 0, w: 12, h: height },
  ];
  let y = height;
  if (previous && has("attention")) {
    cards.push({
      key: "attention_auto",
      id: "attention",
      x: 0,
      y,
      w: 12,
      h: 180,
    });
    y += 180;
  }
  const links = has(LINKS_CARD) ? LINKS_HEIGHT : 0;
  // The view's padding and the gap between rows take room too.
  const rows = cards.length + 1 + (links ? 1 : 0);
  const gaps = room > 0 ? (rows + 1) * CARD_GAP : 0;
  const h = Math.max(ROW_HEIGHT, room - y - links - gaps);
  const row = ["hosts", ...(has(ALERTS_CARD) ? [ALERTS_CARD] : [])];
  row.push("recent_activity");
  const w = 12 / row.length;
  row.forEach((id, index) =>
    cards.push({ key: `${id}_0`, id, x: index * w, y, w, h }),
  );
  if (links)
    cards.push({
      key: `${LINKS_CARD}_0`,
      id: LINKS_CARD,
      x: 0,
      y: y + h,
      w: 12,
      h: links,
    });
  return cards;
}

/**
 * Cards that showed nearly the same thing as another one and were merged
 * into it in 27.1. A saved layout gets the new card at the same spot.
 */
export const MERGED_CARDS: Record<
  string,
  { into: string; config?: Record<string, unknown> }
> = {
  stats_bar: { into: "fleet" },
  counters_bar: { into: "fleet" },
  "busiest-hosts": { into: "fleet" },
  host_status: { into: "hosts", config: { show: "all" } },
};

/**
 * Swaps merged cards for the card they became, in reading order. When two
 * old cards became one, the first keeps its spot and the rest go, so the
 * cards under them move up. Returns the same array when nothing changes.
 */
export function mergeOldCards<T extends GridCard>(cards: T[]): T[] {
  if (!cards.some((card) => MERGED_CARDS[card.id])) return cards;
  const order = [...cards].sort((a, b) => a.y - b.y || a.x - b.x);
  const taken = new Set(
    cards.filter((card) => !MERGED_CARDS[card.id]).map((card) => card.id),
  );
  const swapped = new Map<string, T | null>();
  for (const card of order) {
    const merge = MERGED_CARDS[card.id];
    if (!merge) continue;
    // A merged card that keeps its own settings stays one per place.
    const single = !merge.config;
    if (single && taken.has(merge.into)) {
      swapped.set(card.key, null);
      continue;
    }
    taken.add(merge.into);
    swapped.set(card.key, {
      ...card,
      id: merge.into,
      ...(merge.config ? { config: { ...merge.config, ...card.config } } : {}),
    });
  }
  let out = cards.flatMap((card) => {
    if (!swapped.has(card.key)) return [card];
    const next = swapped.get(card.key);
    return next ? [next] : [];
  });
  // An old strip was shorter than the fleet card; move what was under it down.
  for (const fleet of out.filter(
    (card) => swapped.get(card.key) === card && card.id === "fleet",
  )) {
    const h = fleet.h ?? FLEET_HEIGHT;
    if (h >= FLEET_HEIGHT) continue;
    const bottom = fleet.y + h;
    const grow = FLEET_HEIGHT - h;
    out = out.map((card) =>
      card.key === fleet.key
        ? { ...card, h: FLEET_HEIGHT }
        : card.y >= bottom
          ? { ...card, y: card.y + grow }
          : card,
    );
  }
  // Cards under a dropped one move up into its place.
  const settled = new Map(
    settleTiles(
      out.map((card) => ({
        id: card.key,
        x: card.x,
        y: card.y,
        w: card.w,
        h: card.h ?? ROW_HEIGHT,
      })),
    ).map((box) => [box.id, box.y]),
  );
  return out.map((card) => {
    const y = settled.get(card.key) ?? card.y;
    return y === card.y ? card : { ...card, y };
  });
}
