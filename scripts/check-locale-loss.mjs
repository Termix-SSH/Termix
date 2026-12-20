#!/usr/bin/env node
/**
 * Finds English text that had a translation in an older release (core at a
 * git ref, plus the plugin repos in --plugins) but is untranslated now.
 *
 *   node scripts/check-locale-loss.mjs [--ref v26.12.1] [--plugins ../Plugins]
 *     [--langs de_DE,ja_JP] [--show 5]
 *
 * Exit 1 when any language lost text.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : fallback;
};
const REF = arg("--ref", "v26.12.1");
const PLUGINS = arg("--plugins", path.join(root, "..", "Plugins"));
const SHOW = Number(arg("--show", "5"));
const LOCALES = "src/ui/locales";

/** Flattens nested strings to dotted keys. */
export function flatten(value, prefix = "", out = {}) {
  if (typeof value === "string") out[prefix] = value;
  else if (value && typeof value === "object")
    for (const [key, inner] of Object.entries(value))
      flatten(inner, prefix ? `${prefix}.${key}` : key, out);
  return out;
}

/** English text to translation, for one language in one source. */
export function textMap(en, lang, into = new Map()) {
  const english = flatten(en);
  const translated = flatten(lang);
  for (const [key, text] of Object.entries(english)) {
    const value = translated[key];
    if (value && value !== text && !into.has(text)) into.set(text, value);
  }
  return into;
}

const PLURAL = /_(zero|one|two|few|many|other)$/;

/** Plural forms the language uses, from its locale name like ja_JP. */
export function pluralForms(locale) {
  try {
    return new Set(
      new Intl.PluralRules(locale.replace("_", "-")).resolvedOptions()
        .pluralCategories,
    );
  } catch {
    return null;
  }
}

/**
 * Keys whose English had a translation before but has no text now. A value
 * kept equal to the English was written on purpose (like "Snippets" in
 * German), and plural forms the language does not use never get text.
 */
export function lostKeys(en, lang, before, forms = null) {
  const translated = flatten(lang);
  const lost = [];
  for (const [key, text] of Object.entries(flatten(en))) {
    if (translated[key] !== undefined) continue;
    const plural = key.match(PLURAL);
    if (plural && forms && !forms.has(plural[1])) continue;
    if (before.has(text)) lost.push(key);
  }
  return lost;
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function gitJson(file) {
  try {
    return JSON.parse(
      execFileSync("git", ["-C", root, "show", `${REF}:${file}`], {
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
        stdio: ["ignore", "pipe", "ignore"],
      }),
    );
  } catch {
    return null;
  }
}

function main() {
  const langs = (
    arg("--langs", "") ||
    fs
      .readdirSync(path.join(root, LOCALES, "translated"))
      .filter((name) => name.endsWith(".json"))
      .map((name) => name.slice(0, -5))
      .join(",")
  ).split(",");
  const oldEn = gitJson(`${LOCALES}/en.json`);
  if (!oldEn) throw new Error(`no ${LOCALES}/en.json at ${REF}`);
  const pluginDirs = fs.existsSync(PLUGINS)
    ? fs
        .readdirSync(PLUGINS)
        .map((name) => path.join(PLUGINS, name, "locales"))
        .filter((dir) => fs.existsSync(path.join(dir, "en.json")))
    : [];
  const en = readJson(path.join(root, LOCALES, "en.json"));
  let failed = false;
  for (const lang of langs) {
    const before = new Map();
    textMap(oldEn, gitJson(`${LOCALES}/translated/${lang}.json`) ?? {}, before);
    for (const dir of pluginDirs)
      textMap(
        readJson(path.join(dir, "en.json")) ?? {},
        readJson(path.join(dir, "translated", `${lang}.json`)) ?? {},
        before,
      );
    const now = readJson(
      path.join(root, LOCALES, "translated", `${lang}.json`),
    );
    const lost = lostKeys(en, now ?? {}, before, pluralForms(lang));
    if (lost.length) failed = true;
    console.log(
      `${lost.length ? "LOST" : "ok  "}  ${lang}  ${lost.length}${
        lost.length && SHOW ? `  ${lost.slice(0, SHOW).join(", ")}` : ""
      }`,
    );
  }
  process.exit(failed ? 1 : 0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
