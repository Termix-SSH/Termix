#!/usr/bin/env node
/**
 * Writes src/ui/theme/tokens.css from src/ui/theme/tokens.ts, and adds new
 * token names to token-names.json (names only ever get added there).
 *   node scripts/generate-theme-css.mjs          write both
 *   node scripts/generate-theme-css.mjs --check  fail when either is stale
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = path.join(root, "src/ui/theme");
const { TOKENS, tokenCss, tokenVar } = await import(
  path.join(dir, "tokens.ts")
);

function block(selector, base, only) {
  const lines = [];
  for (const token of TOKENS) {
    if (only && token.dark === token.light) continue;
    lines.push(`  ${tokenVar(token.name)}: ${tokenCss(token, token[base])};`);
  }
  return `${selector} {\n${lines.join("\n")}\n}\n`;
}

const css = [
  "/* Made by scripts/generate-theme-css.mjs from tokens.ts. Do not edit. */\n",
  block(":root", "dark", false),
  block(":root.light", "light", true),
].join("\n");

const namesFile = path.join(dir, "token-names.json");
const shipped = fs.existsSync(namesFile)
  ? JSON.parse(fs.readFileSync(namesFile, "utf8"))
  : [];
const names = [...new Set([...shipped, ...TOKENS.map((t) => t.name)])];
const namesText = `${JSON.stringify(names, null, 2)}\n`;

const cssFile = path.join(dir, "tokens.css");
if (process.argv.includes("--check")) {
  const stale = [];
  if (!fs.existsSync(cssFile) || fs.readFileSync(cssFile, "utf8") !== css)
    stale.push("src/ui/theme/tokens.css");
  if (
    !fs.existsSync(namesFile) ||
    fs.readFileSync(namesFile, "utf8") !== namesText
  )
    stale.push("src/ui/theme/token-names.json");
  if (stale.length) {
    console.error(
      `${stale.join(" and ")} out of date. Run node scripts/generate-theme-css.mjs`,
    );
    process.exit(1);
  }
} else {
  fs.writeFileSync(cssFile, css);
  fs.writeFileSync(namesFile, namesText);
}
