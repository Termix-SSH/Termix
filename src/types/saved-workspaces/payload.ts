import { withoutSecrets } from "../tab-data.js";

/** What a saved workspace holds. The server and the app read it the same way. */

export const WORKSPACE_NAME_MAX = 80;
export const WORKSPACES_PER_USER = 100;
const MAX_TABS = 200;
const MAX_SPLITS = 50;
const MAX_PANES = 64;
const MAX_DEPTH = 12;
const MAX_PAYLOAD_CHARS = 256 * 1024;

/** A command may hold a password, and a session only lives for a while. */
const NEVER_SAVED = ["executeCommand", "attachSessionId"];

type SavedLayoutNode =
  | { kind: "pane"; id: string; tabId: string | null }
  | {
      kind: "split";
      id: string;
      direction: "row" | "column";
      children: SavedLayoutNode[];
      sizes: number[];
    };

interface SavedWorkspaceTab {
  slotId: string;
  type: string;
  hostSyncId: string | null;
  hostNameSnapshot: string | null;
  label: string;
  customLabel?: string;
  group?: string;
  data?: Record<string, unknown>;
}

interface SavedWorkspaceSplit {
  slotId: string;
  label: string;
  group?: string;
  root: SavedLayoutNode;
  focusedPaneId: string;
}

export interface SavedWorkspacePayload {
  version: 1 | 2;
  tabs: SavedWorkspaceTab[];
  activeSlotId: string | null;
  splits?: SavedWorkspaceSplit[];
  /** The slotIds in tab bar order, splits included. */
  order?: string[];
  /** Version 1: one split as a fixed mode, from old plugin versions. */
  splitMode?: string;
  paneTabIds?: (string | null)[];
  rowSizes?: number[];
  rowColSizes?: number[][];
}

type Raw = Record<string, unknown>;

const isObject = (value: unknown): value is Raw =>
  !!value && typeof value === "object" && !Array.isArray(value);

const text = (value: unknown, max = 255): string | undefined =>
  typeof value === "string" && value ? value.slice(0, max) : undefined;

const numbers = (value: unknown): number[] | undefined =>
  Array.isArray(value) && value.length <= MAX_PANES
    ? value.filter((entry): entry is number => Number.isFinite(entry))
    : undefined;

/** Tab data that is fine to keep: no secrets, commands or live sessions. */
export function savableTabData(
  data: Raw | undefined,
): Record<string, unknown> | undefined {
  const kept = withoutSecrets(data);
  if (!isObject(kept)) return undefined;
  for (const key of NEVER_SAVED) delete kept[key];
  return Object.keys(kept).length > 0 ? kept : undefined;
}

/** The payload before tabs had `data` kept these beside it. */
function tabData(raw: Raw): Record<string, unknown> | undefined {
  if (isObject(raw.data)) return savableTabData(raw.data);
  const old: Raw = {};
  for (const key of ["fleetId", "initialFilePath", "initialPath"]) {
    if (raw[key]) old[key] = raw[key];
  }
  return savableTabData(old);
}

function readTab(raw: unknown, index: number): SavedWorkspaceTab | null {
  if (!isObject(raw)) return null;
  const type = text(raw.type, 100);
  if (!type) return null;
  const customLabel = text(raw.customLabel);
  const group = text(raw.group);
  const data = tabData(raw);
  return {
    slotId: text(raw.slotId, 100) ?? `tab-${index}`,
    type,
    hostSyncId: text(raw.hostSyncId) ?? null,
    hostNameSnapshot: text(raw.hostNameSnapshot) ?? null,
    label: text(raw.label) ?? type,
    ...(customLabel ? { customLabel } : {}),
    ...(group ? { group } : {}),
    ...(data ? { data } : {}),
  };
}

function readNode(
  raw: unknown,
  depth: number,
  count: { panes: number },
): SavedLayoutNode | null {
  if (!isObject(raw) || depth > MAX_DEPTH) return null;
  const id = text(raw.id, 100);
  if (!id) return null;
  if (raw.kind === "pane") {
    count.panes++;
    if (count.panes > MAX_PANES) return null;
    return { kind: "pane", id, tabId: text(raw.tabId, 100) ?? null };
  }
  const { direction, children } = raw;
  if (raw.kind !== "split" || !Array.isArray(children)) return null;
  if (direction !== "row" && direction !== "column") return null;
  const read = children.map((child) => readNode(child, depth + 1, count));
  const kept = read.filter((child): child is SavedLayoutNode => !!child);
  if (kept.length === 0 || kept.length !== read.length) return null;
  return {
    kind: "split",
    id,
    direction,
    children: kept,
    sizes: numbers(raw.sizes) ?? [],
  };
}

function readSplit(raw: unknown): SavedWorkspaceSplit | null {
  if (!isObject(raw)) return null;
  const root = readNode(raw.root, 0, { panes: 0 });
  const slotId = text(raw.slotId, 100);
  if (!root || !slotId) return null;
  const group = text(raw.group);
  return {
    slotId,
    label: text(raw.label) ?? "",
    ...(group ? { group } : {}),
    root,
    focusedPaneId: text(raw.focusedPaneId, 100) ?? "",
  };
}

function readOldSplit(raw: Raw): Partial<SavedWorkspacePayload> {
  const splitMode = text(raw.splitMode, 40);
  if (!splitMode || !Array.isArray(raw.paneTabIds)) return {};
  const rowSizes = numbers(raw.rowSizes);
  const rowColSizes = Array.isArray(raw.rowColSizes)
    ? raw.rowColSizes.slice(0, MAX_PANES).map((row) => numbers(row) ?? [])
    : undefined;
  return {
    splitMode,
    paneTabIds: raw.paneTabIds
      .slice(0, MAX_PANES)
      .map((id: unknown) => text(id, 100) ?? null),
    ...(rowSizes ? { rowSizes } : {}),
    ...(rowColSizes ? { rowColSizes } : {}),
  };
}

/**
 * A payload with only the fields a workspace has, or null when it is not one
 * or is too big. Reading a payload twice gives the same result.
 */
export function readWorkspacePayload(
  raw: unknown,
): SavedWorkspacePayload | null {
  if (!isObject(raw) || !Array.isArray(raw.tabs)) return null;
  const splits = Array.isArray(raw.splits) ? raw.splits : null;
  if (raw.tabs.length > MAX_TABS || (splits && splits.length > MAX_SPLITS)) {
    return null;
  }
  const payload: SavedWorkspacePayload = {
    version: raw.version === 1 ? 1 : 2,
    tabs: raw.tabs
      .map(readTab)
      .filter((tab): tab is SavedWorkspaceTab => !!tab),
    activeSlotId: text(raw.activeSlotId, 100) ?? null,
    ...(splits
      ? {
          splits: splits
            .map(readSplit)
            .filter((split): split is SavedWorkspaceSplit => !!split),
        }
      : readOldSplit(raw)),
    ...(Array.isArray(raw.order)
      ? {
          order: raw.order
            .slice(0, MAX_TABS + MAX_SPLITS)
            .filter((id): id is string => typeof id === "string"),
        }
      : {}),
  };
  return JSON.stringify(payload).length > MAX_PAYLOAD_CHARS ? null : payload;
}

/** The same for stored JSON. */
export function parseWorkspacePayload(
  json: unknown,
): SavedWorkspacePayload | null {
  if (typeof json !== "string") return null;
  try {
    return readWorkspacePayload(JSON.parse(json));
  } catch {
    return null;
  }
}

export function readWorkspaceName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  return name && name.length <= WORKSPACE_NAME_MAX ? name : null;
}

/** One row of the list. The payload is only sent when one is opened. */
export interface SavedWorkspaceSummary {
  id: number;
  syncId: string | null;
  name: string;
  tabCount: number;
  updatedAt: string;
}

/** The start page value that names a workspace. */
const START_PREFIX = "workspace:";
export const workspaceStartPage = (syncId: string): string =>
  `${START_PREFIX}${syncId}`;
export const startPageWorkspace = (startPage: string): string | null =>
  startPage.startsWith(START_PREFIX)
    ? startPage.slice(START_PREFIX.length)
    : null;
