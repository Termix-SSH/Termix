/**
 * Every visual value Termix draws with. This is the only place values live:
 * scripts/generate-theme-css.mjs writes tokens.css from it, the Tailwind
 * theme in theme.css maps its scales to these variables only, and a theme
 * file can change any of them within the limits below.
 *
 * No DOM here: the server reads it too, to clean theme files.
 */

export type TokenKind = "color" | "length" | "number" | "font" | "shadow";

export type TokenGroup =
  "colors" | "lines" | "corners" | "spacing" | "sizes" | "type" | "shadows";

export type TokenValue = string | number;

export interface TokenDef {
  /** The CSS variable is --tmx-<name>. Never rename without an alias. */
  name: string;
  group: TokenGroup;
  kind: TokenKind;
  dark: TokenValue;
  light: TokenValue;
  /** Lowest and highest allowed value, for lengths and numbers. */
  min?: number;
  max?: number;
  /** Where it is used, in one short line. */
  use: string;
}

export const TOKEN_GROUPS: readonly TokenGroup[] = [
  "colors",
  "lines",
  "corners",
  "spacing",
  "sizes",
  "type",
  "shadows",
];

export const UI_FONT =
  'system-ui, -apple-system, "Segoe UI", "Roboto", "Noto Sans", "Ubuntu", "Cantarell", "Helvetica Neue", "Arial", sans-serif';
const MONO_FONT =
  '"JetBrains Mono Variable", "JetBrains Mono", ui-monospace, "SFMono-Regular", "Menlo", "Consolas", monospace';

function color(
  name: string,
  dark: string,
  light: string,
  use: string,
): TokenDef {
  return { name, group: "colors", kind: "color", dark, light, use };
}

function length(
  name: string,
  group: TokenGroup,
  value: number,
  min: number,
  max: number,
  use: string,
): TokenDef {
  return {
    name,
    group,
    kind: "length",
    dark: value,
    light: value,
    min,
    max,
    use,
  };
}

export const TOKENS: readonly TokenDef[] = [
  color(
    "content",
    "#1e1f22",
    "#ffffff",
    "Content background: everything inside the frame",
  ),
  color(
    "frame",
    "#2b2d30",
    "#f7f8fa",
    "Frame background: sidebar, top bar, bottom bar, menus, dialogs",
  ),
  color(
    "field",
    "#161719",
    "#eef0f3",
    "Inputs, selects and text areas: differs from every area under them",
  ),
  color("fg", "#dfe1e5", "#17181a", "Text"),
  color(
    "fg-dim",
    "#a8abb3",
    "#5f636d",
    "Dim text: hints, counts, secondary columns",
  ),
  color("selected", "#2a3d64", "#d4e2ff", "Selected row and item background"),
  color("selected-fg", "#ffffff", "#000000", "Text on a selected row"),
  color(
    "hover",
    "#393b40",
    "#e6e8ed",
    "Hover, normal buttons, the selected tool",
  ),
  color(
    "group",
    "#313337",
    "#eff0f4",
    "Open folder bars and striped rows: between frame and hover",
  ),
  color("primary", "#4a4d55", "#e3e5ea", "Main button background"),
  color("primary-fg", "#ffffff", "#17181a", "Main button text"),
  color(
    "accent",
    "#3574f0",
    "#3574f0",
    "Active tab mark, checked boxes, progress",
  ),
  color("accent-fg", "#ffffff", "#ffffff", "Marks drawn on the accent color"),
  color("link", "#7fa9fb", "#315fbd", "Links and link buttons"),
  color("ok", "#6fb978", "#1c7633", "Good state: connected, running"),
  color("warn", "#f2c55c", "#8a6100", "Warning state"),
  color("error", "#f4868b", "#bd3237", "Error state, danger buttons"),
  color("chart-1", "#338ced", "#257de0", "Chart line 1"),
  color("chart-2", "#e76624", "#f47230", "Chart line 2"),
  color("chart-3", "#00a888", "#00b894", "Chart line 3"),
  color("chart-4", "#d28e05", "#f2a600", "Chart line 4"),
  color("chart-5", "#e24d8b", "#ee7fac", "Chart line 5"),
  color("chart-6", "#0aac23", "#008a17", "Chart line 6"),
  color("chart-7", "#9887ef", "#6a4ce2", "Chart line 7"),
  color("chart-8", "#eb6263", "#ec4647", "Chart line 8"),
  color("focus", "#3574f0", "#3574f0", "Keyboard focus ring"),
  color("overlay", "#00000099", "#0000004d", "Shade behind dialogs"),
  color("scrollbar", "#5a5d63", "#c4c7ce", "Scrollbar thumb"),

  {
    name: "line",
    group: "lines",
    kind: "color",
    dark: "#43454a",
    light: "#d3d5db",
    use: "The one line color, wherever two areas meet",
  },
  length("line-width", "lines", 1, 1, 2, "The one line width"),

  length("radius-control", "corners", 6, 0, 12, "Buttons, inputs, selects"),
  length("radius-card", "corners", 6, 0, 16, "Cards, menus, dialogs"),
  length("radius-pane", "corners", 0, 0, 8, "Panes and side by side areas"),
  length("radius-pill", "corners", 999, 0, 999, "Badges and pills"),

  length("space-1", "spacing", 4, 2, 8, "Smallest gap: icon to label"),
  length("space-2", "spacing", 8, 4, 12, "Gap between controls"),
  length("space-3", "spacing", 12, 6, 18, "Padding inside rows and cards"),
  length("space-4", "spacing", 16, 8, 24, "Padding inside panes and forms"),
  length("space-6", "spacing", 24, 12, 36, "Gap between sections"),

  length("tab-bar", "sizes", 42, 32, 56, "Tab bar height"),
  length("tool-row", "sizes", 38, 30, 52, "Tool row height"),
  length("action-row", "sizes", 40, 32, 56, "Action row height"),
  length("table-head", "sizes", 30, 24, 44, "Table head height"),
  length("row", "sizes", 30, 24, 44, "Row height in tables, lists and trees"),
  length("control", "sizes", 28, 22, 40, "Button, input and select height"),
  length("status-bar", "sizes", 24, 20, 36, "Bottom bar height"),
  length("sidebar", "sizes", 250, 180, 420, "Sidebar width"),
  length(
    "side-list",
    "sizes",
    320,
    240,
    480,
    "Side list width, beside a terminal",
  ),
  length(
    "list",
    "sizes",
    220,
    160,
    360,
    "List width in the list and detail layout",
  ),
  length("icon", "sizes", 16, 12, 24, "Icon size"),
  length("touch", "sizes", 44, 40, 56, "Smallest touch target on a phone"),
  length(
    "short-field",
    "sizes",
    70,
    56,
    112,
    "Width for a number or short value",
  ),
  length(
    "compact-list",
    "sizes",
    112,
    84,
    180,
    "Height of a short list or text area",
  ),
  length(
    "preview-icon",
    "sizes",
    56,
    40,
    80,
    "Placeholder in an empty preview",
  ),
  length(
    "preview-width",
    "sizes",
    896,
    640,
    1200,
    "Largest media preview width",
  ),
  length("form-label", "sizes", 160, 100, 260, "Label column width in forms"),
  length("form-width", "sizes", 400, 320, 640, "Short form column width"),
  length("dialog", "sizes", 480, 360, 720, "Small dialog width"),
  length("menu", "sizes", 200, 160, 320, "Smallest menu width"),

  {
    name: "font-ui",
    group: "type",
    kind: "font",
    dark: UI_FONT,
    light: UI_FONT,
    use: "Interface font",
  },
  {
    name: "font-mono",
    group: "type",
    kind: "font",
    dark: MONO_FONT,
    light: MONO_FONT,
    use: "Code, paths and ids",
  },
  length(
    "font-small",
    "type",
    12,
    10,
    14,
    "Small text: status bar, badges, hints",
  ),
  length("font-normal", "type", 13, 11, 16, "Normal text"),
  length("font-medium", "type", 14, 12, 18, "Dialog titles"),
  length("font-large", "type", 16, 14, 22, "Section headings on big pages"),
  length("font-title", "type", 20, 16, 28, "Big numbers and the login title"),
  {
    name: "weight-normal",
    group: "type",
    kind: "number",
    dark: 400,
    light: 400,
    min: 300,
    max: 500,
    use: "Normal weight",
  },
  {
    name: "weight-strong",
    group: "type",
    kind: "number",
    dark: 600,
    light: 600,
    min: 500,
    max: 800,
    use: "Strong weight: main buttons, heads",
  },
  {
    name: "line-height",
    group: "type",
    kind: "number",
    dark: 1.4,
    light: 1.4,
    min: 1.2,
    max: 1.8,
    use: "Line height",
  },

  {
    name: "shadow-menu",
    group: "shadows",
    kind: "shadow",
    dark: "0 4 16 0 #00000080",
    light: "0 4 16 0 #00000029",
    use: "Menus, popovers and tooltips",
  },
  {
    name: "shadow-dialog",
    group: "shadows",
    kind: "shadow",
    dark: "0 8 32 0 #00000099",
    light: "0 8 32 0 #00000033",
    use: "Dialogs",
  },
];

/**
 * Old token names and the token that replaced them. A theme file that still
 * uses an old name keeps working. tokens.test.ts fails when a name that
 * shipped (token-names.json) disappears without an entry here.
 */
export const TOKEN_ALIASES: Readonly<Record<string, string>> = {};

export const TOKENS_BY_NAME: ReadonlyMap<string, TokenDef> = new Map(
  TOKENS.map((token) => [token.name, token]),
);

export type Density = "compact" | "normal" | "roomy";

export const DENSITIES: readonly Density[] = ["compact", "normal", "roomy"];

/** Density only moves spacing and size tokens; normal is the base. */
export const DENSITY_PRESETS: Readonly<
  Record<Density, Readonly<Record<string, number>>>
> = {
  compact: {
    "space-1": 2,
    "space-2": 6,
    "space-3": 8,
    "space-4": 12,
    "space-6": 16,
    "tool-row": 34,
    "action-row": 34,
    "table-head": 26,
    row: 26,
    control: 24,
    "status-bar": 22,
  },
  normal: {},
  roomy: {
    "space-1": 6,
    "space-2": 10,
    "space-3": 16,
    "space-4": 20,
    "space-6": 32,
    "tool-row": 44,
    "action-row": 46,
    "table-head": 36,
    row: 36,
    control: 32,
    "status-bar": 28,
  },
};

/** The CSS variable a token is drawn from. */
export function tokenVar(name: string): string {
  return `--tmx-${name}`;
}

/**
 * Lengths are written in rem against the 14px Normal root, so the interface
 * size setting scales them like everything else. Lines stay in px so they
 * are always one crisp device line.
 */
export const REM_BASE = 14;

const PX_TOKENS = new Set(["line-width"]);

/** The CSS text for one token value. Values must already be clean. */
export function tokenCss(def: TokenDef, value: TokenValue): string {
  switch (def.kind) {
    case "length": {
      const px = Number(value);
      if (PX_TOKENS.has(def.name) || px === 0) return `${px}px`;
      return `${Number((px / REM_BASE).toFixed(5))}rem`;
    }
    case "number":
      return String(Number(value));
    case "shadow":
      return shadowCss(String(value));
    default:
      return String(value);
  }
}

/** "x y blur spread #color" in px, or "none". */
export function shadowCss(value: string): string {
  if (value === "none") return "none";
  const [x, y, blur, spread, shade] = value.split(" ");
  const px = (part: string) =>
    `${Number((Number(part) / REM_BASE).toFixed(5))}rem`;
  return `${px(x)} ${px(y)} ${px(blur)} ${px(spread)} ${shade}`;
}
