/**
 * A user's host Overview layouts: one shared by every host and, for hosts
 * with Only this host on, their own. Each card is one "id|x|y|w|h" line.
 */
export interface OverviewLayouts {
  /** The layout every host uses. Missing means the default. */
  layout?: string[];
  /** Hosts with their own layout, by host id. */
  hosts?: Record<string, string[]>;
}

export interface OverviewCardLine {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

const MAX_CARDS = 60;
const MAX_HOSTS = 500;
const ID = /^[A-Za-z0-9_.:-]{1,120}$/;
const HOST_ID = /^\d{1,12}$/;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function decodeOverviewLine(line: unknown): OverviewCardLine | null {
  if (typeof line !== "string" || line.length > 200) return null;
  const [id, ...rest] = line.split("|");
  if (!id || !ID.test(id) || rest.length !== 4) return null;
  const [x, y, w, h] = rest.map(Number);
  if (![x, y, w, h].every(Number.isFinite)) return null;
  const width = clamp(w, 2, 12);
  return {
    id,
    x: clamp(x, 0, 12 - width),
    y: clamp(y, 0, 1_000_000),
    w: width,
    h: clamp(h, 48, 10000),
  };
}

export function encodeOverviewLine(card: OverviewCardLine): string {
  return [card.id, card.x, Math.round(card.y), card.w, Math.round(card.h)].join(
    "|",
  );
}

/** Valid lines only, each card once. An empty list stays, it means no cards. */
export function sanitizeOverviewLines(input: unknown): string[] | undefined {
  if (!Array.isArray(input)) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of input) {
    const card = decodeOverviewLine(line);
    if (!card || seen.has(card.id)) continue;
    seen.add(card.id);
    out.push(encodeOverviewLine(card));
    if (out.length >= MAX_CARDS) break;
  }
  return out;
}

export function sanitizeOverviewLayouts(
  input: unknown,
): OverviewLayouts | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input))
    return undefined;
  const raw = input as Record<string, unknown>;
  const out: OverviewLayouts = {};
  const layout = sanitizeOverviewLines(raw.layout);
  if (layout) out.layout = layout;
  if (raw.hosts && typeof raw.hosts === "object" && !Array.isArray(raw.hosts)) {
    const hosts: Record<string, string[]> = {};
    let count = 0;
    for (const [hostId, lines] of Object.entries(raw.hosts)) {
      if (!HOST_ID.test(hostId)) continue;
      const clean = sanitizeOverviewLines(lines);
      if (!clean) continue;
      hosts[hostId] = clean;
      if (++count >= MAX_HOSTS) break;
    }
    if (count > 0) out.hosts = hosts;
  }
  return out.layout || out.hosts ? out : undefined;
}
