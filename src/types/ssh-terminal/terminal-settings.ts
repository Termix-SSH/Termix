/**
 * The terminal's look and behavior: this plugin's host, user and admin
 * settings, and the 2.8 `terminalConfig` shape they replaced.
 *
 * Shared by the backend (import, the 2.8 host payload) and the frontend (the
 * terminal and the host editor), so both read one list of keys.
 */

export interface TerminalThemeColors {
  background: string;
  foreground: string;
  cursor?: string;
  cursorAccent?: string;
  selectionBackground?: string;
  selectionForeground?: string;
  black: string;
  red: string;
  green: string;
  yellow: string;
  blue: string;
  magenta: string;
  cyan: string;
  white: string;
  brightBlack: string;
  brightRed: string;
  brightGreen: string;
  brightYellow: string;
  brightBlue: string;
  brightMagenta: string;
  brightCyan: string;
  brightWhite: string;
}

interface SyntaxHighlightingOptions {
  logLevels: boolean;
  paths: boolean;
  timestamps: boolean;
  ipAddresses: boolean;
  urls: boolean;
  numbers: boolean;
}

/** The palette colors a highlight can use, so it follows the theme. */
export const HIGHLIGHT_COLORS = [
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "brightRed",
  "brightGreen",
  "brightYellow",
  "brightBlue",
  "brightMagenta",
  "brightCyan",
] as const;
export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number];

export const MAX_HIGHLIGHT_RULES = 50;
export const MAX_HIGHLIGHT_PATTERN = 200;

/** Text the user wants colored in the terminal. */
export interface HighlightRule {
  id: string;
  pattern: string;
  regex: boolean;
  matchCase: boolean;
  color: HighlightColor;
}

/** A host's own highlights, added to the user's or used instead of them. */
export interface HostHighlights {
  rules: HighlightRule[];
  replace: boolean;
}

export type CursorStyle = "block" | "underline" | "bar";
export type BellStyle = "none" | "sound" | "visual" | "both";
export type FastScrollModifier = "alt" | "ctrl" | "shift";
export type BackspaceMode = "normal" | "control-h";
type HostLocalEcho = "default" | "off" | "auto" | "on";
export type ShellIntegration = "off" | "auto";
type HostLinkClickBehavior = "default" | "confirm" | "direct" | "modifier";

/** How a terminal looks. Each value follows the host defaults unless the host sets it. */
export interface TerminalAppearance {
  theme: string;
  cursorBlink: boolean;
  cursorStyle: CursorStyle;
  fontSize: number;
  fontFamily: string;
  scrollback: number;
  letterSpacing: number;
  /** Space around the text, in px. */
  padding: number;
  lineHeight: number;
  bellStyle: BellStyle;
  minimumContrastRatio: number;
  backgroundImage: string;
  backgroundImageOpacity: number;
  customThemeColors: TerminalThemeColors | null;
  /** Draw programming ligatures such as arrows and comparisons. */
  fontLigatures: boolean;
  /** The local time beside the output, never part of the text. */
  showTimes: boolean;
}

/** How a terminal behaves on one host. */
export interface TerminalBehavior {
  rightClickSelectsWord: boolean;
  /** Ctrl or Cmd plus the wheel changes the font size. */
  wheelZoom: boolean;
  macOptionIsMeta: boolean;
  fastScrollModifier: FastScrollModifier;
  fastScrollSensitivity: number;
  backspaceMode: BackspaceMode;
  autoMosh: boolean;
  moshCommand: string;
  autoTmux: boolean;
  /** With one tmux session, ask instead of attaching, so a new one can start. */
  autoTmuxAskWhenOne: boolean;
  /** Teach a new shell to mark its commands and folder. */
  shellIntegration: ShellIntegration;
  /** Show messages programs send with OSC 9, 99 and 777. */
  programNotifications: boolean;
  useSSHTitle: boolean;
  syntaxHighlighting: boolean;
  syntaxHighlightingOptions: SyntaxHighlightingOptions;
  linkClickBehavior: HostLinkClickBehavior;
  localEcho: HostLocalEcho;
  passwordPromptAutoFill: boolean;
  sudoPasswordAutoFill: boolean;
  /** Fill su prompts with the password saved for the target user. */
  suPasswordAutoFill: boolean;
  autoReconnect: boolean;
  keepOpenOnExit: boolean;
  cloudflareTunnelEnabled: boolean;
  cloudflareTunnelHostname: string;
  cloudflareTunnelPort: number;
  cloudflareTunnelClientId: string;
  cloudflareTunnelClientSecret: string;
  /** The kitty keyboard protocol, so programs can tell every key apart. */
  kittyKeyboard: boolean;
  hostHighlights: HostHighlights;
}

/** Everything the host editor's Terminal tab edits. */
export type HostTerminalSettings = TerminalAppearance & TerminalBehavior;

const APPEARANCE_KEYS = [
  "theme",
  "cursorBlink",
  "cursorStyle",
  "fontSize",
  "fontFamily",
  "scrollback",
  "letterSpacing",
  "padding",
  "lineHeight",
  "bellStyle",
  "minimumContrastRatio",
  "backgroundImage",
  "backgroundImageOpacity",
  "customThemeColors",
  "fontLigatures",
  "showTimes",
] as const satisfies readonly (keyof TerminalAppearance)[];

/** The look of a terminal, which a host-less one like the local terminal reads from defaults. */
export const TERMINAL_APPEARANCE_KEYS: readonly string[] = APPEARANCE_KEYS;

const BEHAVIOR_KEYS = [
  "rightClickSelectsWord",
  "wheelZoom",
  "macOptionIsMeta",
  "fastScrollModifier",
  "fastScrollSensitivity",
  "backspaceMode",
  "autoMosh",
  "moshCommand",
  "autoTmux",
  "autoTmuxAskWhenOne",
  "shellIntegration",
  "programNotifications",
  "useSSHTitle",
  "syntaxHighlighting",
  "syntaxHighlightingOptions",
  "linkClickBehavior",
  "localEcho",
  "passwordPromptAutoFill",
  "sudoPasswordAutoFill",
  "suPasswordAutoFill",
  "autoReconnect",
  "keepOpenOnExit",
  "cloudflareTunnelEnabled",
  "cloudflareTunnelHostname",
  "cloudflareTunnelPort",
  "cloudflareTunnelClientId",
  "cloudflareTunnelClientSecret",
  "kittyKeyboard",
  "hostHighlights",
] as const satisfies readonly (keyof TerminalBehavior)[];

export const DEFAULT_MOSH_COMMAND = "mosh-server new -s -l LANG=en_US.UTF-8";
const DEFAULT_FONT_FAMILY = "Caskaydia Cove Nerd Font Mono";

const DEFAULT_SYNTAX_HIGHLIGHTING: SyntaxHighlightingOptions = {
  logLevels: true,
  paths: true,
  timestamps: true,
  ipAddresses: true,
  urls: true,
  numbers: true,
};

export const DEFAULT_APPEARANCE: TerminalAppearance = {
  theme: "termix",
  cursorBlink: true,
  cursorStyle: "bar",
  fontSize: 14,
  fontFamily: DEFAULT_FONT_FAMILY,
  scrollback: 10000,
  letterSpacing: 0,
  padding: 0,
  lineHeight: 1,
  bellStyle: "none",
  minimumContrastRatio: 1,
  backgroundImage: "",
  backgroundImageOpacity: 0.15,
  customThemeColors: null,
  fontLigatures: false,
  showTimes: false,
};

export const DEFAULT_BEHAVIOR: TerminalBehavior = {
  rightClickSelectsWord: false,
  wheelZoom: true,
  macOptionIsMeta: false,
  fastScrollModifier: "alt",
  fastScrollSensitivity: 5,
  backspaceMode: "normal",
  autoMosh: false,
  moshCommand: "",
  autoTmux: false,
  autoTmuxAskWhenOne: false,
  shellIntegration: "off",
  programNotifications: true,
  useSSHTitle: false,
  syntaxHighlighting: true,
  syntaxHighlightingOptions: DEFAULT_SYNTAX_HIGHLIGHTING,
  linkClickBehavior: "confirm",
  localEcho: "auto",
  passwordPromptAutoFill: true,
  sudoPasswordAutoFill: false,
  suPasswordAutoFill: false,
  autoReconnect: false,
  keepOpenOnExit: false,
  cloudflareTunnelEnabled: false,
  cloudflareTunnelHostname: "",
  cloudflareTunnelPort: 443,
  cloudflareTunnelClientId: "",
  cloudflareTunnelClientSecret: "",
  kittyKeyboard: true,
  hostHighlights: { rules: [], replace: false },
};

export const DEFAULT_HOST_TERMINAL_SETTINGS: HostTerminalSettings = {
  ...DEFAULT_APPEARANCE,
  ...DEFAULT_BEHAVIOR,
};

export interface SavedCustomTheme {
  id: string;
  name: string;
  colors: TerminalThemeColors;
}

export type RightClickAction = "copyPaste" | "menu" | "native";

/** The ssh-terminal user settings the terminal reads. */
export interface TerminalUserSettings {
  customThemes: SavedCustomTheme[];
  commandAutocomplete: boolean;
  /** Save no commands to the history for now. */
  pauseHistory: boolean;
  /** rz and sz file transfers in the browser. */
  zmodem: boolean;
  rightClickAction: RightClickAction;
  ctrlVPaste: boolean;
  copyOnSelect: boolean;
  /** Draw with WebGL, falling back to the DOM renderer when it fails. */
  gpuRendering: boolean;
  /** Show sixel and iTerm inline images. */
  inlineImages: boolean;
  /** Read terminal output to a screen reader. */
  screenReaderMode: boolean;
  highlights: HighlightRule[];
}

export const DEFAULT_USER_SETTINGS: TerminalUserSettings = {
  customThemes: [],
  commandAutocomplete: false,
  pauseHistory: false,
  zmodem: true,
  rightClickAction: "copyPaste",
  ctrlVPaste: true,
  copyOnSelect: false,
  gpuRendering: true,
  inlineImages: true,
  screenReaderMode: false,
  highlights: [],
};

const ENUMS: Record<string, readonly string[]> = {
  cursorStyle: ["block", "underline", "bar"],
  bellStyle: ["none", "sound", "visual", "both"],
  fastScrollModifier: ["alt", "ctrl", "shift"],
  backspaceMode: ["normal", "control-h"],
  linkClickBehavior: ["default", "confirm", "direct", "modifier"],
  shellIntegration: ["off", "auto"],
  localEcho: ["default", "off", "auto", "on"],
};

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** A JSON string or an object as an object, anything else as null. */
function asObject(value: unknown): Record<string, unknown> | null {
  let parsed = value;
  if (typeof parsed === "string") {
    if (!parsed) return null;
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return null;
    }
  }
  return isObject(parsed) ? parsed : null;
}

function finite(value: unknown): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** Stored highlight rules, without the ones that don't fit. */
export function readHighlightRules(value: unknown): HighlightRule[] {
  let parsed = value;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  const rules: HighlightRule[] = [];
  for (const item of parsed) {
    if (rules.length >= MAX_HIGHLIGHT_RULES) break;
    if (!isObject(item)) continue;
    const { id, pattern, color } = item;
    if (typeof id !== "string" || !id) continue;
    if (typeof pattern !== "string" || !pattern) continue;
    if (pattern.length > MAX_HIGHLIGHT_PATTERN) continue;
    if (!HIGHLIGHT_COLORS.includes(color as HighlightColor)) continue;
    rules.push({
      id,
      pattern,
      color: color as HighlightColor,
      regex: item.regex === true,
      matchCase: item.matchCase === true,
    });
  }
  return rules;
}

/** The rules a terminal colors: the host's first, then the user's. */
export function activeHighlightRules(
  host: HostHighlights | null | undefined,
  user: HighlightRule[] | null | undefined,
): HighlightRule[] {
  const own = host?.rules ?? [];
  return host?.replace ? own : [...own, ...(user ?? [])];
}

const isString = (value: unknown): value is string => typeof value === "string";

const nonEmpty = (value: unknown) =>
  isString(value) && value ? value : undefined;

const tunnelText = (value: unknown) =>
  isString(value) && value !== "[object Object]" ? value : undefined;

const clearableText = (value: unknown) => {
  if (value === null) return "";
  return isString(value) ? value : undefined;
};

function readTheme(value: unknown): unknown {
  // 2.8 spelled the app-following theme several ways.
  const old = ["Termix Dark", "Termix Light", "termixDark", "termixLight"];
  return isString(value) && old.includes(value) ? "termix" : nonEmpty(value);
}

function readHostHighlights(value: unknown): HostHighlights | undefined {
  const stored = asObject(value);
  if (!stored) return undefined;
  return {
    rules: readHighlightRules(stored.rules),
    replace: stored.replace === true,
  };
}

/** How each key that is not a switch or a fixed choice is read. */
const READERS: Partial<
  Record<keyof HostTerminalSettings, (value: unknown) => unknown>
> = {
  theme: readTheme,
  fontFamily: nonEmpty,
  cloudflareTunnelHostname: tunnelText,
  cloudflareTunnelClientId: tunnelText,
  cloudflareTunnelClientSecret: tunnelText,
  backgroundImage: clearableText,
  moshCommand: clearableText,
  customThemeColors: (value) =>
    value === null || isObject(value) ? value : undefined,
  hostHighlights: readHostHighlights,
  syntaxHighlightingOptions: (value) =>
    isObject(value) ? { ...DEFAULT_SYNTAX_HIGHLIGHTING, ...value } : undefined,
  cloudflareTunnelPort: finite,
  fontSize: finite,
  scrollback: finite,
  letterSpacing: finite,
  padding: finite,
  lineHeight: finite,
  minimumContrastRatio: finite,
  backgroundImageOpacity: finite,
  fastScrollSensitivity: finite,
};

/** One key's value, typed, or undefined when it does not fit the key. */
function pick(key: keyof HostTerminalSettings, value: unknown): unknown {
  if (value === undefined) return undefined;
  const choices = ENUMS[key];
  if (choices) {
    return isString(value) && choices.includes(value) ? value : undefined;
  }
  const read = READERS[key];
  if (read) return read(value);
  return typeof value === "boolean" ? value : undefined;
}

/** The keys of an object that fit, typed, with everything else dropped. */
function pickTerminalValues(
  source: Record<string, unknown> | null | undefined,
  keys: readonly (keyof HostTerminalSettings)[],
): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  if (!source) return values;
  for (const key of keys) {
    const value = pick(key, source[key]);
    if (value !== undefined) values[key] = value;
  }
  return values;
}

/** The host settings a 2.8 `terminalConfig` carried, each one typed. */
export function hostSettingsFromTerminalConfig(
  terminalConfig: unknown,
): Record<string, unknown> {
  const config = asObject(terminalConfig);
  if (!config) return {};
  return pickTerminalValues(config, [...BEHAVIOR_KEYS, ...APPEARANCE_KEYS]);
}

/** Stored host values over the defaults, each one typed. */
export function readHostTerminalSettings(
  values: Record<string, unknown> | null | undefined,
): HostTerminalSettings {
  const typed = pickTerminalValues(values, [
    ...APPEARANCE_KEYS,
    ...BEHAVIOR_KEYS,
  ]);
  return {
    ...DEFAULT_HOST_TERMINAL_SETTINGS,
    ...typed,
  } as HostTerminalSettings;
}

export function readUserSettings(
  values: Record<string, unknown> | null | undefined,
): TerminalUserSettings {
  const source = values ?? {};
  const themes = Array.isArray(source.customThemes)
    ? source.customThemes
    : typeof source.customThemes === "string"
      ? (() => {
          try {
            const parsed = JSON.parse(source.customThemes as string);
            return Array.isArray(parsed) ? parsed : [];
          } catch {
            return [];
          }
        })()
      : [];
  return {
    customThemes: themes.filter(
      (theme): theme is SavedCustomTheme =>
        isObject(theme) &&
        typeof theme.id === "string" &&
        typeof theme.name === "string" &&
        isObject(theme.colors),
    ),
    commandAutocomplete: source.commandAutocomplete === true,
    pauseHistory: source.pauseHistory === true,
    zmodem: source.zmodem !== false,
    rightClickAction:
      source.rightClickAction === "menu" || source.rightClickAction === "native"
        ? source.rightClickAction
        : "copyPaste",
    ctrlVPaste: source.ctrlVPaste !== false,
    copyOnSelect: source.copyOnSelect === true,
    gpuRendering: source.gpuRendering !== false,
    inlineImages: source.inlineImages !== false,
    screenReaderMode: source.screenReaderMode === true,
    highlights: readHighlightRules(source.highlights),
  };
}

/**
 * What a terminal on a host runs with: the host's values over the built-in
 * ones. The host's values already follow its host defaults, and for a host
 * shared with this user its look follows theirs.
 */
export function resolveTerminalSettings(
  host: HostTerminalSettings | null | undefined,
): TerminalAppearance & TerminalBehavior {
  const own = host ?? DEFAULT_HOST_TERMINAL_SETTINGS;
  const resolved = {} as Record<string, unknown>;
  for (const key of APPEARANCE_KEYS) {
    resolved[key] = own[key] ?? DEFAULT_APPEARANCE[key];
  }
  for (const key of BEHAVIOR_KEYS) resolved[key] = own[key];
  return resolved as unknown as TerminalAppearance & TerminalBehavior;
}

/**
 * The host's settings in the 2.8 `terminalConfig` shape, for clients that
 * still read it (Termix-Mobile).
 */
export function terminalConfigFromHostSettings(
  values: Record<string, unknown>,
): Record<string, unknown> {
  const settings = readHostTerminalSettings(values);
  const config: Record<string, unknown> = {};
  for (const key of BEHAVIOR_KEYS) config[key] = settings[key];
  for (const key of APPEARANCE_KEYS) config[key] = settings[key];
  if (config.linkClickBehavior === "default") delete config.linkClickBehavior;
  if (config.localEcho === "default") delete config.localEcho;
  return config;
}
