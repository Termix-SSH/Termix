// Which keys of en.json no code asks for. A key is looked up whole, as
// "<feature>:<key>", inside its own feature folder, or built from parts.

export interface Source {
  file: string;
  text: string;
}

// Words that come from a server or another program at run time.
const AT_RUN_TIME = [
  // JSON lint codes from the editor
  /^editorLint\.json\./,
  // the sign-in result page the backend draws
  /^features\.(opkssh|vault)\.resultPage\./,
  // every feature's name and description, read by id
  /^features\.[^.]+\.plugin\.(name|description)$/,
  // Proxmox guest states
  /^features\.proxmox\.state\./,
];

const WORD = "[A-Za-z0-9_-]+";
const PLURAL = /_(zero|one|two|few|many|other)$/;

interface Lookups {
  literals: Set<string>;
  /** Lookups like "a.b." + x, where anything under the start counts. */
  starts: Set<string>;
  /** Lookups with a hole in the middle or at the end. */
  shapes: RegExp[];
  /** Lookups like `group.${word}`, where the word must be in the code. */
  groups: Set<string>;
}

function emptyLookups(): Lookups {
  return {
    literals: new Set(),
    starts: new Set(),
    shapes: [],
    groups: new Set(),
  };
}

const escape = (text: string) => text.replace(/[.\\]/g, "\\$&");

function addTemplate(into: Lookups, template: string) {
  const parts = template.split(/\$\{[^}]*\}/);
  const [start] = parts;
  const tail = parts.slice(1).join("");
  // `${group}.rest` is read with its file, below. `settings.${entry.id}` is
  // answered by the settings list, which the test asks directly.
  if (!start || (start === "settings." && !tail)) return;
  const segments = start.replace(/^[^:]+:/, "").split(".");
  // Two whole segments are specific enough to cover everything below.
  if (segments.length > 2) into.starts.add(start);
  else if (/[A-Za-z]/.test(tail)) {
    into.shapes.push(new RegExp(`^${parts.map(escape).join(WORD)}$`));
  } else if (parts.length === 2 && start.endsWith(".")) into.groups.add(start);
  else if (start.includes(".")) into.starts.add(start);
}

/** Every dotted group in the key list, like "a" and "a.b" of "a.b.c". */
function groupNames(keys: string[]): Set<string> {
  const names = new Set<string>();
  for (const key of keys) {
    const parts = key.split(".");
    for (let i = 1; i < parts.length; i++) {
      names.add(parts.slice(0, i).join("."));
    }
  }
  return names;
}

// `${GROUP}.rest`: the group is spelled out somewhere in the same file.
function addGroupTemplates(
  into: Lookups,
  text: string,
  literals: string[],
  feature: string | undefined,
  known: Set<string>,
) {
  const here = literals
    .flatMap((word) => [word, `features.${feature}.${word}`])
    .filter((word) => known.has(word));
  const constants = new Map(
    [
      ...text.matchAll(
        /const ([A-Z][A-Z0-9_]*) = ["'`]([A-Za-z0-9_.-]+)["'`]/g,
      ),
    ].map((m) => [m[1], m[2]]),
  );
  const built = /`\$\{([A-Za-z_]+)\}((?:\.(?:[A-Za-z0-9_]|\$\{[^}]*\})+)+)`/g;
  for (const [, name, tail] of text.matchAll(built)) {
    const constant = constants.get(name);
    if (!/[A-Za-z]/.test(tail.replace(/\$\{[^}]*\}/g, ""))) {
      if (constant) into.groups.add(`${constant}.`);
      continue;
    }
    const rest = tail
      .split(/\$\{[^}]*\}/)
      .map(escape)
      .join(WORD);
    for (const group of constant ? [constant] : here) {
      into.shapes.push(new RegExp(`^${escape(group)}${rest}$`));
    }
  }
}

function readSource(
  into: Lookups,
  text: string,
  feature: string | undefined,
  known: Set<string>,
) {
  // "label|hint" pairs hold two keys.
  const literals = [
    ...text.matchAll(/["'`]([A-Za-z0-9_][A-Za-z0-9_.:|-]*)["'`]/g),
  ].flatMap((m) => m[1].split("|"));
  for (const literal of literals) into.literals.add(literal);
  for (const [, template] of text.matchAll(
    /`((?:[A-Za-z0-9_.:|-]|\$\{[^}`]*\})+)`/g,
  )) {
    for (const part of template.split("|")) {
      if (part.includes("${")) addTemplate(into, part);
    }
  }
  for (const [, start] of text.matchAll(
    /["']([A-Za-z0-9_][A-Za-z0-9_.:-]*\.)["']\s*\+/g,
  )) {
    into.starts.add(start);
  }
  for (const [, prefix] of text.matchAll(
    /keyPrefix:\s*["'`]([A-Za-z0-9_.-]+)["'`]/g,
  )) {
    for (const word of literals) into.literals.add(`${prefix}.${word}`);
  }
  addGroupTemplates(into, text, literals, feature, known);
}

// `group.${word}`
function inGroup(key: string, groups: Set<string>, words: Set<string>) {
  return [...groups].some(
    (group) => key.startsWith(group) && words.has(key.slice(group.length)),
  );
}

function found(key: string, lookups: Lookups, words: Set<string>): boolean {
  return (
    lookups.literals.has(key) ||
    [...lookups.starts].some((start) => key.startsWith(start)) ||
    lookups.shapes.some((shape) => shape.test(key)) ||
    inGroup(key, lookups.groups, words)
  );
}

// Core screens outside a feature folder read features.classic-layout through
// the app-api t, or get that t handed to them.
function shellId(file: string, text: string): string | undefined {
  return /src\/ui\//.test(file) && !text.includes('from "react-i18next"')
    ? "classic-layout"
    : undefined;
}

export function unusedKeys(keys: string[], sources: Source[]): string[] {
  const known = groupNames(keys);
  const all = emptyLookups();
  const byFeature = new Map<string, Lookups>();
  for (const { file, text } of sources) {
    const feature = /features\/([^/]+)\//.exec(file)?.[1];
    readSource(all, text, feature, known);
    const id = feature ?? shellId(file, text);
    if (!id) continue;
    let own = byFeature.get(id);
    if (!own) byFeature.set(id, (own = emptyLookups()));
    readSource(own, text, id, known);
  }
  return keys.filter((full) => {
    const key = full.replace(PLURAL, "");
    if (AT_RUN_TIME.some((rule) => rule.test(key))) return false;
    if (found(key, all, all.literals)) return false;
    const feature = /^features\.([^.]+)\.(.*)$/.exec(key);
    if (!feature) return true;
    const [, id, rest] = feature;
    const own = byFeature.get(id);
    return !(
      found(`${id}:${rest}`, all, all.literals) ||
      (own && found(rest, own, all.literals))
    );
  });
}
