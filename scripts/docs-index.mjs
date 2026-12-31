#!/usr/bin/env node
/**
 * Writes src/ui/lib/docs-index.json, the docs pages and headings that Find
 * anything searches without asking anyone. Run it when the docs change:
 *
 *   npm run docs:index                 reads ../Docs
 *   npm run docs:index -- --docs <dir>
 *
 * The Docs build checks every path and heading in it (check-app-links.mjs).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Each docs folder and where the site serves it. The pages of the retired
// plugins and the generated API reference are left out.
const SECTIONS = [
  { dir: "docs", base: "" },
  { dir: "develop", base: "develop" },
];

/** The anchor Docusaurus gives a heading. */
export function anchor(text) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}_\- ]/gu, "")
    .replace(/ /g, "-");
}

function plain(text) {
  return text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/[`*]/g, "")
    .trim();
}

/** The lines of a page that are not inside a code block. */
function proseLines(text) {
  let fence = "";
  return text.split("\n").filter((line) => {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (!mark) return !fence;
    if (!fence) fence = mark;
    else if (mark.startsWith(fence)) fence = "";
    return false;
  });
}

/** Every heading with its level and the anchor it gets on the page. */
function readHeadings(text) {
  const used = new Map();
  const headings = [];
  for (const line of proseLines(text)) {
    const match = /^(#{1,6})\s+(.*)$/.exec(line);
    if (!match) continue;
    const custom = /\s*\{#([^}]+)\}\s*$/.exec(match[2]);
    const name = plain(match[2].slice(0, custom?.index));
    const id = custom?.[1] ?? anchor(name);
    const seen = used.get(id) ?? 0;
    used.set(id, seen + 1);
    headings.push({
      level: match[1].length,
      name,
      id: seen ? `${id}-${seen}` : id,
    });
  }
  return headings;
}

/** Where the site serves a page, from its file and its own id or slug. */
function routeOf(file, base, meta) {
  const parts = file.replace(/\.mdx?$/, "").split("/");
  const own = meta("id");
  if (own) parts[parts.length - 1] = own;
  if (/^(index|readme)$/i.test(parts.at(-1))) parts.pop();
  const slug = meta("slug");
  if (slug !== undefined) {
    if (slug.startsWith("/")) parts.length = 0;
    else parts.pop();
    parts.push(slug);
  }
  return [base, ...parts]
    .join("/")
    .replace(/\/+/g, "/")
    .replace(/^\/|\/$/g, "");
}

/** One markdown file as [title, path, [[heading, anchor]]], or null. */
export function readPage(text, file, base) {
  const front = /^---\n([\s\S]*?)\n---\n/.exec(text);
  const meta = (key) =>
    new RegExp(`^${key}:\\s*["']?(.*?)["']?\\s*$`, "m").exec(
      front?.[1] ?? "",
    )?.[1];
  if (meta("draft") === "true" || meta("unlisted") === "true") return null;

  const headings = readHeadings(text.slice(front?.[0].length ?? 0));
  const title =
    meta("title") || headings.find((h) => h.level === 1 && h.name)?.name;
  if (!title) return null;
  const listed = headings
    .filter((h) => (h.level === 2 || h.level === 3) && h.name)
    .map((h) => [h.name, h.id]);
  return [title, routeOf(file, base, meta), listed];
}

export function buildIndex(docsDir) {
  const pages = [];
  for (const { dir, base } of SECTIONS) {
    const from = path.join(docsDir, dir);
    const files = fs
      .readdirSync(from, { recursive: true })
      .map((file) => String(file).split(path.sep).join("/"))
      // A leading underscore is a partial that other pages include.
      .filter((file) => /\.mdx?$/.test(file) && !/(^|\/)_/.test(file))
      .sort();
    for (const file of files) {
      const text = fs.readFileSync(path.join(from, file), "utf8");
      const page = readPage(text.replace(/\r\n/g, "\n"), file, base);
      if (page) pages.push(page);
    }
  }
  return pages;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const at = process.argv.indexOf("--docs");
  const docs = path.resolve(root, at >= 0 ? process.argv[at + 1] : "../Docs");
  const pages = buildIndex(docs);
  fs.writeFileSync(
    path.join(root, "src/ui/lib/docs-index.json"),
    JSON.stringify(pages) + "\n",
  );
  console.log(`${pages.length} docs pages`);
}
