/**
 * How someone set up the frame: a fixed list of choices, each with a default.
 * The defaults are layout A, so anyone who never opens Settings > Layout sees
 * exactly that. Saved per user in ui_preferences under "layout", holding only
 * the values that differ from the default. The phone layout ignores all of it.
 */

interface BooleanOption {
  kind: "boolean";
  default: boolean;
}

interface ChoiceOption<T extends string> {
  kind: "choice";
  choices: readonly T[];
  default: T;
  /** Values older builds or hand edits used, mapped to a current one. */
  old?: Record<string, T>;
  /** Was an on and off switch once: what on and off mean now. */
  wasSwitch?: { on: T; off: T };
}

interface IdOption {
  kind: "id";
  default: string;
}

interface NumberOption {
  kind: "number";
  default: number;
  min: number;
  max: number;
}

const LAYOUT_SCHEMA = {
  tabBar: {
    kind: "choice",
    choices: ["off", "top", "bottom"],
    default: "off",
    wasSwitch: { on: "top", off: "off" },
  } as ChoiceOption<"off" | "top" | "bottom">,
  toolRow: {
    kind: "choice",
    choices: ["top", "left"],
    default: "top",
    old: { side: "left", list: "left", start: "left" },
  } as ChoiceOption<"top" | "left">,
  sidebarSide: {
    kind: "choice",
    choices: ["left", "right"],
    default: "left",
    old: { start: "left", end: "right" },
  } as ChoiceOption<"left" | "right">,
  /** Read so old saves load; pins always show now. */
  pinnedPages: { kind: "boolean", default: true } as BooleanOption,
  openInTree: { kind: "boolean", default: true } as BooleanOption,
  /** Always, only while a job runs or needs a look, or never. */
  bottomBar: {
    kind: "choice",
    choices: ["always", "busy", "off"],
    default: "always",
    old: { auto: "busy", jobs: "busy", running: "busy" },
    wasSwitch: { on: "always", off: "off" },
  } as ChoiceOption<"always" | "busy" | "off">,
  osLogos: { kind: "boolean", default: true } as BooleanOption,
  pluginBadges: { kind: "boolean", default: true } as BooleanOption,
  hostMenuButton: { kind: "boolean", default: true } as BooleanOption,
  tabRefreshButton: { kind: "boolean", default: true } as BooleanOption,
  /** Also the close button on tool row tabs and open sessions. */
  tabCloseButton: { kind: "boolean", default: true } as BooleanOption,
  /** Read so old saves load; the logo menu holds every page now. */
  pageList: {
    kind: "choice",
    choices: ["list", "button"],
    default: "list",
    old: { full: "list", more: "button", menu: "button" },
  } as ChoiceOption<"list" | "button">,
  /** The tool a click on a host opens. Empty means the host's own default. */
  firstTool: { kind: "id", default: "" } as IdOption,
  /** The page opened after sign in, when tabs are not reopened. */
  startPage: { kind: "id", default: "dashboard" } as IdOption,
  /** Most px the pinned pages take before they scroll. 0 fits them all. */
  pinnedHeight: {
    kind: "number",
    default: 0,
    min: 0,
    max: 2000,
  } as NumberOption,
};

type LayoutKey = keyof typeof LAYOUT_SCHEMA;

export interface LayoutSettings {
  tabBar: "off" | "top" | "bottom";
  toolRow: "top" | "left";
  sidebarSide: "left" | "right";
  pinnedPages: boolean;
  openInTree: boolean;
  bottomBar: "always" | "busy" | "off";
  osLogos: boolean;
  pluginBadges: boolean;
  hostMenuButton: boolean;
  tabRefreshButton: boolean;
  tabCloseButton: boolean;
  pageList: "list" | "button";
  firstTool: string;
  startPage: string;
  pinnedHeight: number;
}

/** What is saved: only the keys that differ from the default. */
export type StoredLayout = Partial<LayoutSettings>;

const LAYOUT_KEYS = Object.keys(LAYOUT_SCHEMA) as LayoutKey[];

const ID = /^[a-z0-9][a-z0-9._:-]{0,63}$/i;
const TRUE = new Set(["true", "on", "yes", "1", "show", "shown"]);
const FALSE = new Set(["false", "off", "no", "0", "hide", "hidden"]);

export function defaultLayout(): LayoutSettings {
  const out: Record<string, unknown> = {};
  for (const key of LAYOUT_KEYS) out[key] = LAYOUT_SCHEMA[key].default;
  return out as unknown as LayoutSettings;
}

function readSwitch(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value !== "string") return undefined;
  const text = value.trim().toLowerCase();
  if (TRUE.has(text)) return true;
  return FALSE.has(text) ? false : undefined;
}

function readChoice(
  option: ChoiceOption<string>,
  value: unknown,
): string | undefined {
  const text = typeof value === "string" ? value.trim().toLowerCase() : null;
  if (text !== null && option.choices.includes(text)) return text;
  // Some choices were a switch once.
  const on = option.wasSwitch && readSwitch(value);
  if (option.wasSwitch && on !== undefined) {
    return on ? option.wasSwitch.on : option.wasSwitch.off;
  }
  if (text === null || !option.old) return undefined;
  return Object.hasOwn(option.old, text) ? option.old[text] : undefined;
}

function readValue(key: LayoutKey, value: unknown): unknown {
  const option = LAYOUT_SCHEMA[key];
  if (option.kind === "boolean") return readSwitch(value);
  if (option.kind === "choice") {
    return readChoice(option as ChoiceOption<string>, value);
  }
  if (option.kind === "number") {
    const n = typeof value === "string" ? Number(value) : value;
    if (typeof n !== "number" || !Number.isFinite(n)) return undefined;
    return Math.min(option.max, Math.max(option.min, Math.round(n)));
  }
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  return text === "" || ID.test(text) ? text : undefined;
}

/**
 * Reads a saved layout from anywhere (the server, a sync, an old build):
 * unknown keys and bad values are dropped, old values mapped, and values
 * equal to the default left out so Reset is just an empty object.
 */
export function sanitizeLayout(input: unknown): StoredLayout | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input))
    return undefined;
  const obj = input as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of LAYOUT_KEYS) {
    if (!Object.hasOwn(obj, key)) continue;
    const value = readValue(key, obj[key]);
    if (value !== undefined && value !== LAYOUT_SCHEMA[key].default)
      out[key] = value;
  }
  return Object.keys(out).length > 0 ? (out as StoredLayout) : undefined;
}

/** The full settings the shell reads. */
export function resolveLayout(
  stored: StoredLayout | null | undefined,
): LayoutSettings {
  return { ...defaultLayout(), ...(sanitizeLayout(stored) ?? {}) };
}

/** Pinned at the top of the sidebar until the user picks their own. */
export const DEFAULT_PAGE_PINS = ["dashboard", "hosts", "credentials"];

/** Puts the default pins first, then the given ones, each once. */
export function withDefaultPins(ids: string[]): string[] {
  return [...new Set([...DEFAULT_PAGE_PINS, ...ids])];
}

/**
 * Pins saved before Hosts could be pinned. All hosts sat fixed at the top
 * then, so it goes right after Dashboard, or first.
 */
export function moveOldPins(old: string[]): string[] {
  if (old.includes("hosts")) return old;
  const next = [...old];
  next.splice(old.indexOf("dashboard") + 1, 0, "hosts");
  return next;
}
const MAX_PINNED = 40;

export function sanitizePinnedPages(input: unknown): string[] | undefined {
  if (!Array.isArray(input)) return undefined;
  const out: string[] = [];
  for (const value of input) {
    if (typeof value !== "string" || !ID.test(value) || out.includes(value))
      continue;
    out.push(value);
    if (out.length >= MAX_PINNED) break;
  }
  return out;
}
