/**
 * Reads color schemes from other terminals: iTerm2 (.itermcolors), Windows
 * Terminal (one scheme or a whole settings file) and Alacritty (TOML and the
 * old YAML). The files are untrusted, so only hex colors and a cleaned name
 * ever come out.
 */
import { yamlNestsTooDeep } from "@/lib/yaml-nesting";
import type { TerminalThemeColors } from "../../../../types/ssh-terminal/terminal-settings";
import { TERMINAL_THEMES } from "./theme-palettes";

export const MAX_SCHEME_FILE_BYTES = 256 * 1024;
const MAX_SCHEMES = 100;
const MAX_NAME = 64;

export interface ImportedScheme {
  name: string;
  colors: TerminalThemeColors;
}

export type SchemeImportProblem = "tooLarge" | "unreadable" | "noColors";

export class SchemeImportError extends Error {
  constructor(readonly problem: SchemeImportProblem) {
    super(problem);
  }
}

type Key = keyof TerminalThemeColors;
type Found = Partial<Record<Key, string>>;

const ANSI = [
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
] as const;

const bright = (name: (typeof ANSI)[number]) =>
  `bright${name[0].toUpperCase()}${name.slice(1)}` as Key;

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/** "#rrggbb", or undefined for anything that is not a plain color. */
function hexColor(value: unknown): string | undefined {
  // YAML reads an unquoted 0x1d1f21 as a number.
  if (typeof value === "number") {
    return Number.isInteger(value) && value >= 0 && value <= 0xffffff
      ? `#${value.toString(16).padStart(6, "0")}`
      : undefined;
  }
  if (typeof value !== "string") return undefined;
  const match = /^(?:#|0x)([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(
    value.trim(),
  );
  if (!match) return undefined;
  const digits = match[1];
  const full =
    digits.length === 3
      ? [...digits].map((digit) => digit + digit).join("")
      : digits.slice(0, 6);
  return `#${full.toLowerCase()}`;
}

export function cleanSchemeName(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\p{Cc}\p{Cf}<>]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NAME)
    .trim();
}

function mix(a: string, b: string, amount: number): string {
  const channel = (color: string, at: number) =>
    parseInt(color.slice(at, at + 2), 16);
  return `#${[1, 3, 5]
    .map((at) =>
      Math.round(channel(a, at) * (1 - amount) + channel(b, at) * amount)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/** A whole theme from what the file had, or null when that is too little. */
function complete(found: Found): TerminalThemeColors | null {
  const { background, foreground } = found;
  if (!background || !foreground) return null;
  const ansi = ANSI.flatMap((name) => [found[name], found[bright(name)]]);
  if (ansi.filter(Boolean).length < ANSI.length) return null;
  const colors: TerminalThemeColors = {
    ...TERMINAL_THEMES.termixDark.colors,
    background,
    foreground,
    cursor: found.cursor ?? foreground,
    cursorAccent: found.cursorAccent ?? background,
    selectionBackground:
      found.selectionBackground ?? mix(background, foreground, 0.25),
  };
  if (found.selectionForeground) {
    colors.selectionForeground = found.selectionForeground;
  }
  for (const name of ANSI) {
    colors[name] = found[name] ?? colors[name];
    colors[bright(name) as "brightRed"] =
      found[bright(name)] ?? found[name] ?? colors[bright(name) as "brightRed"];
  }
  return colors;
}

function scheme(found: Found, name: unknown, fallback: string) {
  const colors = complete(found);
  if (!colors) return null;
  return {
    name: cleanSchemeName(name) || cleanSchemeName(fallback) || "Imported",
    colors,
  };
}

/** A plist dict as its key and value pairs. */
function plistDict(element: Element): Map<string, Element> {
  const entries = new Map<string, Element>();
  const children = [...element.children];
  for (let i = 0; i + 1 < children.length; i += 2) {
    if (children[i].tagName !== "key") break;
    entries.set(children[i].textContent ?? "", children[i + 1]);
  }
  return entries;
}

function plistColor(element: Element | undefined): string | undefined {
  if (element?.tagName !== "dict") return undefined;
  const parts = plistDict(element);
  const channels = ["Red", "Green", "Blue"].map((channel) => {
    const value = Number(parts.get(`${channel} Component`)?.textContent ?? NaN);
    return Number.isFinite(value)
      ? Math.round(Math.min(1, Math.max(0, value)) * 255)
          .toString(16)
          .padStart(2, "0")
      : null;
  });
  return channels.includes(null) ? undefined : `#${channels.join("")}`;
}

const ITERM_KEYS: [string, Key][] = [
  ["Background Color", "background"],
  ["Foreground Color", "foreground"],
  ["Cursor Color", "cursor"],
  ["Cursor Text Color", "cursorAccent"],
  ["Selection Color", "selectionBackground"],
  ["Selected Text Color", "selectionForeground"],
  ...ANSI.flatMap((name, i): [string, Key][] => [
    [`Ansi ${i} Color`, name],
    [`Ansi ${i + 8} Color`, bright(name)],
  ]),
];

function parseIterm(text: string, fileName: string): (ImportedScheme | null)[] {
  if (/<!ENTITY/i.test(text)) throw new SchemeImportError("unreadable");
  const document = new DOMParser().parseFromString(text, "application/xml");
  const root = document.documentElement;
  const dict = root?.firstElementChild;
  if (
    document.getElementsByTagName("parsererror").length ||
    root?.tagName !== "plist" ||
    dict?.tagName !== "dict"
  ) {
    throw new SchemeImportError("unreadable");
  }
  const entries = plistDict(dict);
  const found: Found = {};
  for (const [label, key] of ITERM_KEYS) {
    // Newer exports can carry a light and a dark set instead of one.
    const color =
      plistColor(entries.get(label)) ??
      plistColor(entries.get(`${label} (Dark)`));
    if (color) found[key] = color;
  }
  return [scheme(found, undefined, fileName)];
}

/** Windows Terminal's settings file allows comments and trailing commas. */
function stripJsonExtras(text: string): string {
  // A string or comment left open runs to its end, so nothing is read twice.
  const skipped = /"(?:[^"\\\n]|\\.)*"?|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g;
  const noComments = text.replace(skipped, (part) =>
    part.startsWith('"') ? part : " ",
  );
  return noComments.replace(/"(?:[^"\\\n]|\\.)*"?|,(?=\s*[}\]])/g, (part) =>
    part === "," ? "" : part,
  );
}

const WINDOWS_KEYS: [string, Key][] = [
  ["background", "background"],
  ["foreground", "foreground"],
  ["cursorColor", "cursor"],
  ["selectionBackground", "selectionBackground"],
  ...ANSI.flatMap((name): [string, Key][] => {
    const theirs = name === "magenta" ? "purple" : name;
    return [
      [theirs, name],
      [`bright${theirs[0].toUpperCase()}${theirs.slice(1)}`, bright(name)],
    ];
  }),
];

function parseWindowsTerminal(
  text: string,
  fileName: string,
): (ImportedScheme | null)[] {
  let data: unknown;
  try {
    data = JSON.parse(stripJsonExtras(text.replace(/^\uFEFF/, "")));
  } catch {
    throw new SchemeImportError("unreadable");
  }
  const list =
    isObject(data) && Array.isArray(data.schemes) ? data.schemes : [data];
  return list.slice(0, MAX_SCHEMES).map((entry) => {
    if (!isObject(entry)) return null;
    const found: Found = {};
    for (const [theirs, key] of WINDOWS_KEYS) {
      const color = hexColor(entry[theirs]);
      if (color) found[key] = color;
    }
    return scheme(found, entry.name, fileName);
  });
}

async function parseAlacritty(
  text: string,
  fileName: string,
  format: "toml" | "yaml",
): Promise<(ImportedScheme | null)[]> {
  if (format === "yaml" && yamlNestsTooDeep(text)) {
    throw new SchemeImportError("unreadable");
  }
  let data: unknown;
  try {
    data =
      format === "toml"
        ? (await import("smol-toml")).parse(text)
        : (await import("yaml")).parse(text, {
            logLevel: "silent",
            // A long excerpt per error, seconds of them on one long line.
            prettyErrors: false,
          });
  } catch {
    throw new SchemeImportError("unreadable");
  }
  const colors = isObject(data) ? data.colors : undefined;
  if (!isObject(colors)) return [];
  const found: Found = {};
  const take = (key: Key, group: unknown, name: string) => {
    const color = isObject(group) ? hexColor(group[name]) : undefined;
    if (color) found[key] = color;
  };
  take("background", colors.primary, "background");
  take("foreground", colors.primary, "foreground");
  take("cursor", colors.cursor, "cursor");
  take("cursorAccent", colors.cursor, "text");
  take("selectionBackground", colors.selection, "background");
  take("selectionForeground", colors.selection, "text");
  for (const name of ANSI) {
    take(name, colors.normal, name);
    take(bright(name), colors.bright, name);
  }
  return [scheme(found, undefined, fileName)];
}

function formatOf(fileName: string, text: string) {
  const extension = fileName.toLowerCase().split(".").pop();
  if (extension === "itermcolors" || text.trimStart().startsWith("<")) {
    return "iterm";
  }
  if (extension === "toml") return "toml";
  if (extension === "yml" || extension === "yaml") return "yaml";
  return "windows";
}

/** Every scheme in the file that has enough colors to use. */
export async function parseColorSchemes(
  fileName: string,
  text: string,
): Promise<ImportedScheme[]> {
  if (text.length > MAX_SCHEME_FILE_BYTES) {
    throw new SchemeImportError("tooLarge");
  }
  const base = fileName.replace(/\.[^.]*$/, "");
  const format = formatOf(fileName, text);
  const schemes =
    format === "iterm"
      ? parseIterm(text, base)
      : format === "windows"
        ? parseWindowsTerminal(text, base)
        : await parseAlacritty(text, base, format);
  const usable = schemes.filter((entry) => entry !== null);
  if (!usable.length) throw new SchemeImportError("noColors");
  return usable;
}
