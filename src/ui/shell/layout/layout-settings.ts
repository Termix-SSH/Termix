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
}

interface IdOption {
  kind: "id";
  default: string;
}

export const LAYOUT_SCHEMA = {
  tabBar: { kind: "boolean", default: false } as BooleanOption,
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
  pinnedPages: { kind: "boolean", default: true } as BooleanOption,
  openInTree: { kind: "boolean", default: true } as BooleanOption,
  bottomBar: { kind: "boolean", default: true } as BooleanOption,
  osLogos: { kind: "boolean", default: true } as BooleanOption,
  pluginBadges: { kind: "boolean", default: true } as BooleanOption,
  hostMenuButton: { kind: "boolean", default: true } as BooleanOption,
  pageList: {
    kind: "choice",
    choices: ["list", "button"],
    default: "list",
    old: { full: "list", more: "button", menu: "button" },
  } as ChoiceOption<"list" | "button">,
  /** The tool a click on a host opens. Empty means the host's own default. */
  firstTool: { kind: "id", default: "" } as IdOption,
};

export type LayoutKey = keyof typeof LAYOUT_SCHEMA;

export interface LayoutSettings {
  tabBar: boolean;
  toolRow: "top" | "left";
  sidebarSide: "left" | "right";
  pinnedPages: boolean;
  openInTree: boolean;
  bottomBar: boolean;
  osLogos: boolean;
  pluginBadges: boolean;
  hostMenuButton: boolean;
  pageList: "list" | "button";
  firstTool: string;
}

/** What is saved: only the keys that differ from the default. */
export type StoredLayout = Partial<LayoutSettings>;

export const LAYOUT_KEYS = Object.keys(LAYOUT_SCHEMA) as LayoutKey[];

const ID = /^[a-z0-9][a-z0-9._:-]{0,63}$/i;
const TRUE = new Set(["true", "on", "yes", "1", "show", "shown"]);
const FALSE = new Set(["false", "off", "no", "0", "hide", "hidden"]);

export function defaultLayout(): LayoutSettings {
  const out: Record<string, unknown> = {};
  for (const key of LAYOUT_KEYS) out[key] = LAYOUT_SCHEMA[key].default;
  return out as unknown as LayoutSettings;
}

function readValue(key: LayoutKey, value: unknown): unknown {
  const option = LAYOUT_SCHEMA[key];
  if (option.kind === "boolean") {
    if (typeof value === "boolean") return value;
    if (typeof value === "number") return value !== 0;
    if (typeof value === "string") {
      const text = value.trim().toLowerCase();
      if (TRUE.has(text)) return true;
      if (FALSE.has(text)) return false;
    }
    return undefined;
  }
  if (option.kind === "choice") {
    if (typeof value !== "string") return undefined;
    const text = value.trim().toLowerCase();
    const choices = option.choices as readonly string[];
    if (choices.includes(text)) return text;
    return option.old && Object.hasOwn(option.old, text)
      ? option.old[text]
      : undefined;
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

/** Pages the 26.12 rail always showed; old rail pins keep them. */
export const ALWAYS_PINNED_BEFORE = [
  "dashboard",
  "credentials",
  "connections",
  "quick-connect",
  "plugins",
];

/**
 * Page ids pinned under All hosts until the user picks their own: what the
 * 26.12 rail showed by default, so each stays one click away.
 */
export const DEFAULT_PINNED_PAGES = [
  "dashboard",
  "snippets",
  "credentials",
  "connections",
  "quick-connect",
  "plugins",
  "local-terminal",
];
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
