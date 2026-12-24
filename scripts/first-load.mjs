// Which source files the app needs before its first screen shows. The web
// build puts these in a few files and ships only their strings up front
// (vite.config.ts, scripts/vite-locale-split.mjs).
import fs from "node:fs";
import path from "node:path";

/** What has to run before any other code, packages included. */
const EARLY = [
  "src/ui/diagnostics/install-page.ts",
  "src/ui/lib/install-strict-csp.ts",
];
/** What the login page loads. */
const LOGIN = ["src/main.tsx", "src/ui/auth/LoginPage.tsx"];
/** What main.tsx and the shell load by themselves right after a login. */
const APP = [
  "src/ui/shell/BootProgress.tsx",
  "src/ui/boot/SignedInApp.tsx",
  "src/ui/boot/app-session.ts",
  "src/ui/features/alerts/BellMenu.tsx",
];

const IMPORT =
  /^(?:import|export)\s+(?!type\b)([^;"']*?)\s*from\s+["']([^"']+)["']|^import\s+["']([^"']+)["']/gm;
const COMMENTS = /\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm;
const ONLY_EXPORTS =
  /^(?:export\s+(?:type\s+)?\{[^}]*\}\s*from\s*"[^"]+";\s*)+$/;

/** The names in an import or export list, by the name the other file uses. */
const namesOf = (list) =>
  (/\{([^}]*)\}/.exec(list)?.[1] ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item && !item.startsWith("type "))
    .map((item) => item.split(/\s+as\s+/));

const isFile = (file) =>
  fs.statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;

function resolveImport(root, from, spec) {
  let base;
  if (spec.startsWith("@/types"))
    base = path.join(root, "src/types", spec.slice(7));
  else if (spec.startsWith("@/"))
    base = path.join(root, "src/ui", spec.slice(2));
  else if (spec.startsWith(".")) base = path.resolve(path.dirname(from), spec);
  else return null;
  base = base.replace(/\.js$/, "");
  return (
    ["", ".ts", ".tsx", "/index.ts", "/index.tsx"]
      .map((end) => base + end)
      .find(isFile) ?? null
  );
}

/**
 * Files one file imports, not counting import(). A file that only passes on
 * exports, like main-axios.ts, counts for just the names taken from it.
 */
function importsOf(root, file, passesOn) {
  const found = [];
  const take = (spec, list, from) => {
    const target = resolveImport(root, from, spec);
    if (!target) return;
    const exports = passesOn(target);
    if (!exports || !list || list.includes("*")) return found.push(target);
    for (const [name] of namesOf(list))
      for (const [, inner, next] of exports)
        if (namesOf(inner).some((names) => names.at(-1) === name))
          take(next, inner, target);
  };
  for (const [, list, spec, bare] of fs
    .readFileSync(file, "utf8")
    .matchAll(IMPORT))
    take(spec ?? bare, list, file);
  return found;
}

/** Adds the files these ones need, and the ones those need. */
function follow(root, entries, seen, passesOn) {
  const files = entries.map((entry) => path.join(root, entry)).filter(isFile);
  while (files.length) {
    const file = files.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    if (/\.tsx?$/.test(file)) files.push(...importsOf(root, file, passesOn));
  }
  return seen;
}

/** The export lines of a file that has nothing else, else null. */
function exportLists() {
  const known = new Map();
  return (file) => {
    if (known.has(file)) return known.get(file);
    const code = fs.readFileSync(file, "utf8").replace(COMMENTS, "").trim();
    const lists = ONLY_EXPORTS.test(code) ? [...code.matchAll(IMPORT)] : null;
    known.set(file, lists);
    return lists;
  };
}

/**
 * Source files loaded before the first screen: the ones that run before all
 * else, the login's, and all of them.
 */
export function firstLoadFiles(root) {
  const passesOn = exportLists();
  const early = follow(root, EARLY, new Set(), passesOn);
  const login = follow(root, LOGIN, new Set(), passesOn);
  const features = fs
    .readdirSync(path.join(root, "src/ui/features"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap(({ name }) => [
      `src/ui/features/${name}/index.ts`,
      `src/ui/features/${name}/index.tsx`,
    ]);
  return {
    early,
    login,
    all: follow(root, [...APP, ...features], new Set(login), passesOn),
  };
}
