// Splits src/ui/locales/en.json so the first page load carries only the
// strings its own files name. A build reads those files (first-load.mjs) and
// sorts every string by itself, so there is no list to keep:
//
//   virtual:termix-en             core strings the first screens name
//   virtual:termix-en-features    { <id>: () => import(<that feature's>) }
//   virtual:termix-en-rest        the other core strings
//   virtual:termix-en-rest/<id>   the other strings of one feature
//   virtual:termix-en-later       () => import() of every rest
//
// Every source file that loads later and could show text gets an import of the
// rest it needs, so the strings are there before it draws. The dev server
// and tests get all strings at once.
import fs from "node:fs";
import path from "node:path";
import { firstLoadFiles } from "./first-load.mjs";

const CORE = "virtual:termix-en";
const FEATURES = "virtual:termix-en-features";
const FEATURE = "virtual:termix-en-feature/";
const REST = "virtual:termix-en-rest";
const LATER = "virtual:termix-en-later";

/** Strings every feature has that the first screens ask for by its id. */
const OF_EVERY_FEATURE = { whole: ["plugin.name", "signIn"], starts: [] };

/**
 * Names the login page gets from the server: a login method or second factor
 * says how it is called in the backend file that registers it.
 */
function signInNames(root, id) {
  const folder = path.join(root, "src/backend/features", id);
  const whole = new Set();
  if (!fs.existsSync(folder)) return { whole, starts: new Set() };
  for (const file of fs.readdirSync(folder)) {
    if (!/\.ts$/.test(file)) continue;
    const source = fs.readFileSync(path.join(folder, file), "utf8");
    if (!/\.register(LoginMethod|SecondFactor)\(/.test(source)) continue;
    for (const [, name] of source.matchAll(/\blabelKey:\s*"([\w.-]+)"/g))
      whole.add(name);
  }
  return { whole, starts: new Set() };
}

/** The shell keeps its strings under this feature's old id (ShellLayout.tsx). */
const SHELL = "classic-layout";
const isShellFile = (source) => source.includes('"@/app-api"');

const isObject = (value) => value !== null && typeof value === "object";
/** Plural and context forms of a key: name_one, name_other. */
const baseName = (key) => key.replace(/_[a-z]+$/, "");

/**
 * Names in a file that may be keys: whole ones, and the starts of names put
 * together while running ("files.kind." + kind, `files.kind.${kind}`).
 */
export function namesIn(source) {
  const whole = new Set();
  const starts = new Set();
  for (const [, , text] of source.matchAll(/(["'])([\w.:-]+)\1/g))
    (text.endsWith(".") ? starts : whole).add(text);
  for (const [, text, hole] of source.matchAll(/`([\w.:-]*)(\$\{|`)/g)) {
    if (!text) continue;
    if (hole === "`") whole.add(text);
    // One word before the hole ("a${b}") is too little to be a key.
    else if (text.includes(".")) starts.add(text);
  }
  // `hosts.${label}` would take all of hosts. The labels are in the same file.
  for (const start of starts) {
    if (!/^[\w-]+\.$/.test(start)) continue;
    starts.delete(start);
    for (const name of [...whole]) whole.add(start + name);
  }
  return { whole, starts };
}

/** Splits a tree of strings by whether these names mean them. */
export function splitStrings(tree, { whole, starts }) {
  const starting = [...starts];
  const walk = (level, prefix) => {
    const first = {};
    const rest = {};
    for (const [key, value] of Object.entries(level)) {
      const name = prefix + key;
      if (starting.some((start) => name.startsWith(start))) first[key] = value;
      else if (isObject(value) && !Array.isArray(value)) {
        // A list of strings read as one object is named by its own path.
        if (name.includes(".") && whole.has(name)) first[key] = value;
        else {
          const [inner, outer] = walk(value, `${name}.`);
          if (Object.keys(inner).length) first[key] = inner;
          if (Object.keys(outer).length) rest[key] = outer;
        }
      } else if (whole.has(name) || whole.has(prefix + baseName(key)))
        first[key] = value;
      else rest[key] = value;
    }
    return [first, rest];
  };
  return walk(tree, "");
}

function merge(lists) {
  const whole = new Set();
  const starts = new Set();
  for (const names of lists) {
    for (const name of names.whole) whole.add(name);
    for (const name of names.starts) starts.add(name);
  }
  return { whole, starts };
}

/** Sorts en.json into { core, features } and what is left of both. */
export function sortStrings(root, en) {
  const { features = {}, ...core } = en;
  const ui = path.join(root, "src/ui") + path.sep;
  const inFeatures = path.join(ui, "features") + path.sep;
  // It names strings as examples, and shows none.
  const i18n = path.join(ui, "i18n") + path.sep;
  const every = [];
  const own = new Map();
  for (const file of firstLoadFiles(root).all) {
    if (!/\.tsx?$/.test(file) || file.startsWith(i18n)) continue;
    const source = fs.readFileSync(file, "utf8");
    const names = namesIn(source);
    for (const [, prefix] of source.matchAll(/keyPrefix:\s*"([\w.-]+)"/g))
      for (const name of [...names.whole]) names.whole.add(`${prefix}.${name}`);
    every.push(names);
    const id = file.startsWith(inFeatures)
      ? file.slice(inFeatures.length).split(path.sep)[0]
      : isShellFile(source) && SHELL;
    if (id) own.set(id, [...(own.get(id) ?? []), names]);
  }
  const all = merge(every);
  const [firstCore, restCore] = splitStrings(core, all);
  const first = {};
  const rest = {};
  for (const [id, strings] of Object.entries(features)) {
    const mark = `features.${id}.`;
    const named = (names) =>
      new Set(
        [...names]
          .filter((name) => name.startsWith(mark))
          .map((name) => name.slice(mark.length)),
      );
    const outside = { whole: named(all.whole), starts: named(all.starts) };
    outside.starts.delete("");
    [first[id], rest[id]] = splitStrings(
      strings,
      merge([
        OF_EVERY_FEATURE,
        signInNames(root, id),
        outside,
        ...(own.get(id) ?? []),
      ]),
    );
  }
  return {
    core: firstCore,
    features: first,
    rest: restCore,
    featureRest: rest,
  };
}

const hasStrings = (tree) => Object.keys(tree ?? {}).length > 0;
const restOf = (featureRest) =>
  Object.keys(featureRest)
    .filter((id) => hasStrings(featureRest[id]))
    .map((id) => `${REST}/${id}`);

export function localeSplit(root = process.cwd()) {
  const file = path.join(root, "src/ui/locales/en.json");
  const src = path.join(fs.realpathSync(root), "src") + path.sep;
  let build = false;
  let sorted = null;
  let first = null;
  const strings = () => {
    const en = JSON.parse(fs.readFileSync(file, "utf8"));
    if (build) return (sorted ??= sortStrings(root, en));
    const { features = {}, ...core } = en;
    return { core, features, rest: {}, featureRest: {} };
  };
  return {
    name: "termix-locale-split",
    configResolved(config) {
      build = config.command === "build";
    },
    buildStart() {
      sorted = null;
      first = null;
    },
    resolveId(id) {
      return id.startsWith(CORE) ? `\0${id}` : null;
    },
    load(id) {
      if (!id.startsWith(`\0${CORE}`)) return null;
      this.addWatchFile(file);
      const { core, features, rest, featureRest } = strings();
      const name = id.slice(1);
      if (name === CORE) return `export default ${JSON.stringify(core)};`;
      if (name === FEATURES) {
        const rows = Object.keys(features).map(
          (key) =>
            `${JSON.stringify(key)}: () => import(${JSON.stringify(FEATURE + key)})`,
        );
        return `export default {${rows.join(",")}};`;
      }
      if (name.startsWith(FEATURE)) {
        const key = name.slice(FEATURE.length);
        return `export default ${JSON.stringify(features[key] ?? {})};`;
      }
      if (name === LATER) {
        const files = [REST, ...restOf(featureRest)].map(
          (one) => `import(${JSON.stringify(one)})`,
        );
        return `export default () => Promise.all([${files.join(",")}]);`;
      }
      const add = 'import { addEnglish } from "@/i18n/add-english";\n';
      if (name === REST)
        return `${add}addEnglish(null, ${JSON.stringify(rest)});`;
      const key = name.slice(REST.length + 1);
      return `${add}addEnglish(${JSON.stringify(key)}, ${JSON.stringify(featureRest[key] ?? {})});`;
    },
    transform(code, id) {
      if (!build) return null;
      const from = id.split("?")[0];
      if (!from.startsWith(src) || !/\.tsx?$/.test(from)) return null;
      first ??= new Set(
        [...firstLoadFiles(root).all].map((path) => fs.realpathSync(path)),
      );
      // Workers and worklets have no i18next.
      if (first.has(from) || id.includes("worker")) return null;
      const { rest, featureRest } = strings();
      const needs = new Set();
      const feature =
        /^ui[\\/]features[\\/]([^\\/]+)[\\/]/.exec(
          from.slice(src.length),
        )?.[1] ?? (isShellFile(code) ? SHELL : undefined);
      if (/\bt\(|i18n|\bTrans\b|Key\b/.test(code)) {
        needs.add(REST);
        if (hasStrings(featureRest[feature])) needs.add(`${REST}/${feature}`);
      }
      for (const [, other] of code.matchAll(/["'`]features\.([\w-]+)\./g))
        if (hasStrings(featureRest[other])) needs.add(`${REST}/${other}`);
      if (!hasStrings(rest)) needs.delete(REST);
      if (!needs.size) return null;
      return {
        code: `${[...needs].map((name) => `import ${JSON.stringify(name)};`).join("")}${code}`,
        map: null,
      };
    },
  };
}
