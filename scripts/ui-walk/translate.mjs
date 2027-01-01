/**
 * Lets the walk's screen steps, written in English, find the same controls
 * when the app shows another language: page lookups by name match the
 * translated text too.
 */
import fs from "node:fs";

const read = (file) =>
  JSON.parse(
    fs.readFileSync(
      new URL(`../../src/ui/locales/${file}`, import.meta.url),
      "utf8",
    ),
  );

function flatten(node, prefix = "", out = new Map()) {
  for (const [key, value] of Object.entries(node)) {
    if (value && typeof value === "object")
      flatten(value, `${prefix}${key}.`, out);
    else out.set(prefix + key, value);
  }
  return out;
}

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A translation as a pattern, with any text where it takes a value. */
const pattern = (text) =>
  text
    .split(/\{\{[^}]*\}\}/)
    .map(escape)
    .join(".+");

/** English text, by lower case, to every way the language says it. */
export function translations(code) {
  const language = read("languages.json").find((l) => l.code === code);
  if (!language) throw new Error(`no translation for ${code}`);
  const other = flatten(read(`translated/${language.file}.json`));
  const out = new Map();
  for (const [key, english] of flatten(read("en.json"))) {
    const text = other.get(key);
    if (!text || text === english) continue;
    const name = String(english).toLowerCase();
    if (!out.has(name))
      out.set(name, { english: String(english), texts: new Set() });
    out.get(name).texts.add(text);
  }
  return out;
}

const VALUE = /\{\{\s*([^,}\s]+)[^}]*\}\}/g;

/** "Move Lab" is "Move {{name}}" filled in, so the translations are filled too. */
function filled(name, map) {
  const out = [];
  for (const { english, texts } of map.values()) {
    const parts = english.split(/\{\{[^}]*\}\}/);
    // Without words of its own a pattern would match any name.
    if (parts.length < 2 || parts.join("").trim().length < 3) continue;
    const found = new RegExp(`^${parts.map(escape).join("(.+)")}$`, "i").exec(
      name,
    );
    if (!found) continue;
    const keys = [...english.matchAll(VALUE)].map((match) => match[1]);
    for (const text of texts)
      out.push(
        text.replace(VALUE, (_, key) => found[keys.indexOf(key) + 1] ?? ""),
      );
  }
  return out;
}

/** A name, or a pattern of names, as one pattern that also takes the translations. */
export function translated(value, map, exact = false) {
  if (typeof value === "string") {
    const known = map.get(value.toLowerCase())?.texts;
    const also = known ? [...known] : filled(value, map);
    if (!also.length) return value;
    const any = [escape(value), ...also.map(pattern)].join("|");
    return exact ? new RegExp(`^\\s*(${any})\\s*$`) : new RegExp(any, "i");
  }
  if (value instanceof RegExp) {
    const also = [];
    for (const { english, texts } of map.values())
      if (english.length <= 40 && value.test(english)) also.push(...texts);
    if (!also.length) return value;
    // A pattern tied to the start or end stays tied there.
    const start = value.source.startsWith("^") ? "^" : "";
    const end = value.source.endsWith("$") ? "$" : "";
    return new RegExp(
      `${value.source}|${start}(${also.map(pattern).join("|")})${end}`,
      value.flags,
    );
  }
  return value;
}

const BY_TEXT = new Set([
  "getByText",
  "getByPlaceholder",
  "getByTitle",
  "getByLabel",
]);

export function translatePage(page, code) {
  const map = translations(code);
  const wrap = (target) =>
    new Proxy(target, {
      get(object, property) {
        if (property === "raw") return object;
        const value = Reflect.get(object, property, object);
        if (typeof value !== "function") return value;
        return (...args) => {
          if (property === "getByRole" && args[1]?.name !== undefined) {
            const { name, exact, ...rest } = args[1];
            args[1] = { ...rest, name: translated(name, map, exact) };
          } else if (BY_TEXT.has(property)) {
            args[0] = translated(args[0], map, args[1]?.exact);
          } else if (property === "filter") {
            if (args[0]?.hasText !== undefined)
              args[0] = {
                ...args[0],
                hasText: translated(args[0].hasText, map),
              };
            if (args[0]?.has) args[0] = { ...args[0], has: args[0].has.raw };
          }
          const result = value.apply(object, args);
          return isLocator(result) ? wrap(result) : result;
        };
      },
    });
  const isLocator = (value) =>
    Boolean(value) && typeof value.getByRole === "function";
  return wrap(page);
}
