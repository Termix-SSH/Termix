#!/usr/bin/env node
/**
 * Stops the UI drifting away from the theme tokens (PLAN design rules,
 * public copy in src/ui/components/README.md).
 *
 * Every visual value comes from src/ui/theme/tokens.ts, lines and
 * backgrounds are drawn only by the shared parts in src/ui/components, and
 * nothing moves but the spinner and progress parts. Old screens are listed in
 * scripts/ui-drift-allowlist.json with how many of each fault they had. The
 * list may only shrink: a count going up fails, and a count going down fails
 * until the list is lowered with --update.
 *
 *   node scripts/check-ui-drift.cjs           check src/ui and src/main.tsx
 *   node scripts/check-ui-drift.cjs --update  lower the allowlist to today
 */

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const ALLOWLIST = path.join(__dirname, "ui-drift-allowlist.json");

const RULES = {
  "job-progress": "only job views use job progress",
  "raw-color":
    "a color that is not a theme token (hex, rgb(), a palette class or a see-through mix)",
  "raw-length": "a px, rem or em value written in a screen",
  scale:
    "a Tailwind scale value that is not a token (spacing, size, text, font, corner, shadow)",
  arbitrary: "an arbitrary Tailwind value like w-[13px] or bg-[#fff]",
  uppercase: "an all caps label",
  lucide: "a Lucide icon outside the plugin area (use components/icons)",
  line: "a line or background set outside the shared parts (use Pane and the kit)",
  motion: "a transition, animation or smooth scroll",
};

/** Paths (relative to the repo, with /) a rule never looks at, and why. */
const EXEMPT = {
  "job-progress": ["src/ui/jobs/"],
  "raw-color": [
    // Terminal color schemes people pick by name; they are data, not looks.
    "src/ui/features/ssh-terminal/look/theme-palettes.ts",
    "src/ui/features/ssh-terminal/look/terminal-theme.ts",
    // These colors are used in developer console output.
    "src/ui/lib/frontend-logger.ts",
  ],
  line: [
    // The shared parts draw every line and background.
    "src/ui/components/",
    // The class merge config names the line utilities.
    "src/ui/lib/utils.ts",
    // Dev only page that shows the parts.
    "src/ui/gallery/",
  ],
  motion: [
    // The spinner and progress bar are allowed to move.
    "src/ui/components/spinner.tsx",
  ],
  lucide: [
    // Old plugins name Lucide icons in their manifests.
    "src/ui/plugin-host/",
    "src/ui/plugin-frame/",
  ],
};

const SKIP_DIRS = new Set(["node_modules", "dist", "tests", "__fixtures__"]);

// The theme lives here, so values are allowed: tokens, the Tailwind map,
// the old names shim and the motion rules.
const THEME_FILES = ["src/ui/theme/", "src/ui/theme.css"];

const PALETTE =
  "red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone";
const COLOR_UTIL =
  "bg|text|border(?:-[trblxyse])?|fill|stroke|ring|ring-offset|outline|from|via|to|divide|shadow|decoration|accent|caret|placeholder|inset-shadow|drop-shadow";
const PALETTE_CLASS = new RegExp(
  `^(?:${COLOR_UTIL})-(?:(?:${PALETTE})-\\d{2,3}|white|black)(?:\\/\\d+)?$`,
);
const SEE_THROUGH = new RegExp(`^(?:${COLOR_UTIL})-[a-z][\\w-]*\\/\\d+$`);
const HEX =
  /(?<![\w&$/])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/g;
const COLOR_FN = /\b(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb|color-mix)\(/g;
const LENGTH = /(?<![\w$}.-])-?(?:\d+\.?\d*|\.\d+)(?:px|rem|em)\b/g;

// Longest first, so inset-x-2 is read as inset-x and not inset.
const SPACING_UTIL =
  "p|px|py|pt|pr|pb|pl|ps|pe|m|mx|my|mt|mr|mb|ml|ms|me|gap|gap-x|gap-y|space-x|space-y|w|h|size|min-w|min-h|max-w|max-h|inset|inset-x|inset-y|top|right|bottom|left|start|end|translate-x|translate-y|basis|indent|scroll-m[trblxy]?|scroll-p[trblxy]?"
    .split("|")
    .sort((a, b) => b.length - a.length)
    .join("|");
const SPACING_CLASS = new RegExp(`^-?(?:${SPACING_UTIL})-(.+)$`);
const SPACING_OK = new Set([
  "0",
  "1",
  "2",
  "3",
  "4",
  "6",
  "tab-bar",
  "tool-row",
  "action-row",
  "table-head",
  "row",
  "control",
  "status-bar",
  "sidebar",
  "side-list",
  "list",
  "icon",
  "touch",
  "short-field",
  "compact-list",
  "preview-icon",
  "preview-width",
  "form-label",
  "form-width",
  "dialog",
  "menu",
  "full",
  "auto",
  "screen",
  "min",
  "max",
  "fit",
  "none",
  "dvh",
  "svh",
  "lvh",
  "dvw",
  "svw",
  "lvw",
]);
const FRACTION = /^\d+\/\d+$/;
const OTHER_SCALE = [
  /^text-(?:xs|sm|base|lg|\d?xl)$/,
  /^font-(?:sans|serif|heading|thin|extralight|light|medium|semibold|bold|extrabold|black)$/,
  /^leading-(?:none|tight|snug|relaxed|loose|\d+)$/,
  /^tracking-/,
  /^rounded(?:-[trblse]{1,2})?(?:-(?:xs|sm|md|lg|xl|2xl|3xl|4xl|full))?$/,
  /^shadow(?:-(?:2xs|xs|sm|md|lg|xl|2xl|inner))?$/,
];

// Arbitrary values that are layout, not a visual value.
const ARBITRARY_OK =
  /^-?(?:grid-cols|grid-rows|col-span|row-span|col-start|row-start|z|order|content|aspect|columns|flex|origin|object|cursor|will-change|line-clamp|rotate|scale|translate-x|translate-y|list|items|justify|self|place)-[[(]/;
// Sizes tied to the window, the container or a menu library variable.
const ARBITRARY_FLUID =
  /^-?(?:w|h|size|min-w|min-h|max-w|max-h)-(?:\[\d+(?:\.\d+)?(?:vh|vw|dvh|svh|lvh|%|cqw)\]|\(--[\w-]+\))$/;

const LINE_CLASS = [
  /^border(?:-.+)?$/,
  /^divide(?:-.+)?$/,
  /^outline(?:-.+)?$/,
  /^ring(?:-.+)?$/,
  /^shadow-.+$/,
  /^inset-shadow(?:-.+)?$/,
  /^line-(?:t|b|l|r|box)$/,
  /^tab-mark$/,
  /^bg-.+$/,
];
const LINE_OK = new Set([
  "border-0",
  "border-none",
  "outline-none",
  "outline-hidden",
  "outline-0",
  "ring-0",
  "shadow-none",
  "bg-transparent",
  "bg-none",
  "bg-cover",
  "bg-contain",
  "bg-center",
  "bg-no-repeat",
  "bg-repeat",
  "bg-fixed",
  "bg-local",
  "bg-scroll",
  "bg-top",
  "bg-bottom",
  "bg-left",
  "bg-right",
]);

const MOTION_CLASS =
  /^(?:transition(?:-.+)?|animate-.+|duration-.+|ease-.+|delay-.+|scroll-smooth)$/;

function rel(file) {
  return path.relative(ROOT, file).split(path.sep).join("/");
}

function exempt(rule, file) {
  return (EXEMPT[rule] || []).some((prefix) => file.startsWith(prefix));
}

/** Text with comments blanked out, so notes about a rule never trip it. */
function stripComments(source, css) {
  let out = "";
  let quote = "";
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    const next = source[i + 1];
    if (quote) {
      out += c;
      if (c === "\\") {
        out += next ?? "";
        i++;
      } else if (c === quote) quote = "";
      continue;
    }
    if (c === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      const stop = end < 0 ? source.length : end + 2;
      out += source.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop - 1;
      continue;
    }
    if (!css && c === "/" && next === "/" && source[i - 1] !== ":") {
      const end = source.indexOf("\n", i);
      const stop = end < 0 ? source.length : end;
      out += " ".repeat(stop - i);
      i = stop - 1;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    out += c;
  }
  return out;
}

/** The string literals of a script, with ${...} parts split out. */
function strings(source) {
  const found = [];
  const re = /"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g;
  let match;
  while ((match = re.exec(source))) {
    const text = match[1] ?? match[2] ?? match[3] ?? "";
    const line = source.slice(0, match.index).split("\n").length;
    const before = source.slice(Math.max(0, match.index - 40), match.index);
    if (match[3] !== undefined) {
      for (const part of text.split(/\$\{[^}]*\}/))
        found.push({ text: part, line, before });
    } else found.push({ text, line, before });
  }
  return found;
}

/** A class with its variants (hover:, dark:, [&_svg]:) and ! taken off. */
function baseClass(token) {
  let depth = 0;
  let start = 0;
  for (let i = 0; i < token.length; i++) {
    const c = token[i];
    if (c === "[" || c === "(") depth++;
    else if (c === "]" || c === ")") depth--;
    else if (c === ":" && depth === 0) start = i + 1;
  }
  return token.slice(start).replace(/^!|!$/g, "");
}

function classFaults(token) {
  const faults = [];
  const cls = baseClass(token);
  if (!cls || /\s/.test(cls)) return faults;
  if (PALETTE_CLASS.test(cls) || SEE_THROUGH.test(cls))
    faults.push("raw-color");
  const spacing = SPACING_CLASS.exec(cls);
  if (spacing) {
    const value = spacing[1];
    // Only numbers, px and brackets are spacing; "bottom-right" is a word.
    if (
      /^(?:\d|px$|[[(])/.test(value) &&
      !SPACING_OK.has(value) &&
      !FRACTION.test(value) &&
      !/^[[(]/.test(value)
    ) {
      faults.push("scale");
    }
  }
  if (OTHER_SCALE.some((re) => re.test(cls))) faults.push("scale");
  if (
    /-[[(]/.test(cls) &&
    !ARBITRARY_OK.test(cls) &&
    !ARBITRARY_FLUID.test(cls)
  )
    faults.push("arbitrary");
  else if (/^\[[a-z-]+:/.test(cls)) faults.push("arbitrary");
  if (cls === "uppercase") faults.push("uppercase");
  if (LINE_CLASS.some((re) => re.test(cls)) && !LINE_OK.has(cls)) {
    faults.push("line");
  }
  if (MOTION_CLASS.test(cls)) faults.push("motion");
  return faults;
}

const CLASS_CONTEXT = /(?:className=\{?|\b(?:cn|cva|clsx)\([^()]*)\s*$/;

function scriptFaults(source) {
  const faults = [];
  const code = stripComments(source, false);
  const add = (rule, line, what) => faults.push({ rule, line, what });
  const lineOf = (index) => code.slice(0, index).split("\n").length;

  const importRe =
    /(?:from\s+|import\s*\(\s*|require\s*\(\s*)["']([^"']+)["']/g;
  let match;
  while ((match = importRe.exec(code))) {
    const spec = match[1];
    if (spec.endsWith("/job-progress"))
      add("job-progress", lineOf(match.index), spec);
    if (spec === "lucide-react" || spec.startsWith("lucide-react/")) {
      add("lucide", lineOf(match.index), spec);
    }
    if (
      spec === "framer-motion" ||
      spec === "motion" ||
      spec.startsWith("motion/") ||
      spec === "tw-animate-css"
    ) {
      add("motion", lineOf(match.index), spec);
    }
  }
  const smooth = /behavior\s*:\s*["']smooth["']/g;
  while ((match = smooth.exec(code)))
    add("motion", lineOf(match.index), "smooth scroll");

  for (const { text, line, before } of strings(code)) {
    for (const hex of text.match(HEX) || []) add("raw-color", line, hex);
    for (const fn of text.match(COLOR_FN) || []) add("raw-color", line, fn);
    for (const len of text.match(LENGTH) || []) add("raw-length", line, len);
    // A lone plain word ("shadow", "border") is usually data, not a class,
    // unless it is given straight to className or cn().
    if (/^[a-z]+$/.test(text) && !CLASS_CONTEXT.test(before)) continue;
    for (const raw of text.split(/\s+/)) {
      // Classes inside HTML text: class="py-3"> reads as py-3.
      const token = raw
        .replace(/^(?:class(?:Name)?=)?["']/, "")
        .replace(/["'>]+$/, "");
      // Regex sources are not classes.
      if (!token || token.startsWith("/") || token.includes("(?")) continue;
      for (const rule of classFaults(token)) add(rule, line, token);
    }
  }
  return faults;
}

function cssFaults(source) {
  const faults = [];
  const code = stripComments(source, true);
  const add = (rule, index, what) =>
    faults.push({ rule, line: code.slice(0, index).split("\n").length, what });
  let match;
  const hex = new RegExp(HEX.source, "g");
  while ((match = hex.exec(code))) add("raw-color", match.index, match[0]);
  const fn = new RegExp(COLOR_FN.source, "g");
  while ((match = fn.exec(code))) add("raw-color", match.index, match[0]);
  const len = new RegExp(LENGTH.source, "g");
  while ((match = len.exec(code))) add("raw-length", match.index, match[0]);
  const upper = /text-transform\s*:\s*uppercase/g;
  while ((match = upper.exec(code))) add("uppercase", match.index, match[0]);
  const motion =
    /(?:^|[\s;{])((?:transition|animation)(?:-[a-z-]+)?\s*:(?!\s*none\b)|@keyframes\b|scroll-behavior\s*:\s*smooth)/g;
  while ((match = motion.exec(code))) add("motion", match.index, match[1]);
  const line =
    /(?:^|[\s;{])((?:border(?:-(?:top|right|bottom|left|inline|block)(?:-(?:start|end))?)?(?:-(?:color|width|style))?|outline|box-shadow|background(?:-color)?)\s*:(?!\s*(?:none|0|transparent)\s*[;}]))/g;
  while ((match = line.exec(code))) add("line", match.index, match[1]);
  const apply = /@apply\s+([^;]+);/g;
  while ((match = apply.exec(code))) {
    for (const token of match[1].trim().split(/\s+/)) {
      for (const rule of classFaults(token)) add(rule, match.index, token);
    }
  }
  return faults;
}

function walk(dir, out) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (
      /\.(?:tsx?|css)$/.test(entry.name) &&
      !/\.test\.tsx?$/.test(entry.name) &&
      !entry.name.endsWith(".d.ts")
    ) {
      out.push(full);
    }
  }
}

/** Every fault under the given files and folders, by repo relative file. */
function scan(roots, base = ROOT) {
  const files = [];
  for (const root of roots) {
    if (fs.existsSync(root) && fs.statSync(root).isFile()) files.push(root);
    else walk(root, files);
  }
  const byFile = {};
  for (const full of files.sort()) {
    const file = path.relative(base, full).split(path.sep).join("/");
    if (file.startsWith("src/ui/locales/")) continue;
    if (THEME_FILES.some((prefix) => file.startsWith(prefix))) continue;
    const source = fs.readFileSync(full, "utf8");
    const faults = (
      full.endsWith(".css") ? cssFaults(source) : scriptFaults(source)
    ).filter((fault) => !exempt(fault.rule, file));
    if (faults.length) byFile[file] = faults;
  }
  return byFile;
}

function countByRule(faults) {
  const counts = {};
  for (const fault of faults)
    counts[fault.rule] = (counts[fault.rule] || 0) + 1;
  return counts;
}

/**
 * Compares faults with the allowlist. Returns the problems and the lowered
 * allowlist (counts only ever go down, files only ever leave).
 */
function compare(byFile, allowlist) {
  const problems = [];
  const lowered = {};
  const files = new Set([...Object.keys(byFile), ...Object.keys(allowlist)]);
  for (const file of [...files].sort()) {
    const counts = countByRule(byFile[file] || []);
    const allowed = allowlist[file] || {};
    const keep = {};
    for (const rule of new Set([
      ...Object.keys(counts),
      ...Object.keys(allowed),
    ])) {
      const now = counts[rule] || 0;
      const max = allowed[rule] || 0;
      if (now > max) {
        const examples = (byFile[file] || [])
          .filter((fault) => fault.rule === rule)
          .slice(0, 3)
          .map((fault) => `line ${fault.line}: ${fault.what}`)
          .join(", ");
        problems.push(
          `${file}: ${now} x ${RULES[rule]}${max ? ` (allowlist has ${max})` : ""}. ${examples}`,
        );
      } else if (now < max) {
        problems.push(
          `${file}: ${rule} went from ${max} to ${now}, lower the allowlist with node scripts/check-ui-drift.cjs --update`,
        );
      }
      const lowest = Math.min(now, max);
      if (lowest > 0) keep[rule] = lowest;
    }
    if (Object.keys(keep).length) lowered[file] = keep;
  }
  return { problems, lowered };
}

function main() {
  const roots = [path.join(ROOT, "src/ui"), path.join(ROOT, "src/main.tsx")];
  const allowlist = fs.existsSync(ALLOWLIST)
    ? JSON.parse(fs.readFileSync(ALLOWLIST, "utf8"))
    : {};
  const { problems, lowered } = compare(scan(roots), allowlist);
  if (process.argv.includes("--update")) {
    fs.writeFileSync(ALLOWLIST, `${JSON.stringify(lowered, null, 2)}\n`);
    const left = problems.filter((problem) => !problem.includes("--update"));
    if (left.length) {
      console.error(left.join("\n"));
      process.exit(1);
    }
    console.log(
      `ui drift: allowlist lowered, ${Object.keys(lowered).length} old files left`,
    );
    return;
  }
  if (problems.length) {
    console.error(problems.join("\n"));
    console.error(
      "\nUI drift: use the theme tokens and the parts in src/ui/components (src/ui/components/README.md).",
    );
    process.exit(1);
  }
  console.log(
    `ui drift: ok, ${Object.keys(allowlist).length} old files on the allowlist`,
  );
}

if (require.main === module) main();

module.exports = { scan, compare, classFaults, scriptFaults, cssFaults, RULES };
