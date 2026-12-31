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

/** One markdown file as [title, path, [[heading, anchor]]], or null. */
export function readPage(text, file, base) {
  const front = /^---\n([\s\S]*?)\n---\n/.exec(text);
  const meta = (key) =>
    new RegExp(`^${key}:\\s*["']?(.*?)["']?\\s*$`, "m").exec(
      front?.[1] ?? "",
    )?.[1];
  if (meta("draft") === "true" || meta("unlisted") === "true") return null;

  let title = meta("title") ?? "";
  const headings = [];
  const used = new Map();
  let fence = "";
  for (const line of text.slice(front?.[0].length ?? 0).split("\n")) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark) {
      if (!fence) fence = mark;
      else if (mark.startsWith(fence)) fence = "";
      continue;
    }
    if (fence) continue;
    const match = /^(#{1,6})\s+(.*)$/.exec(line);
    if (!match) continue;
    const custom = /\s*\{#([^}]+)\}\s*$/.exec(match[2]);
    const name = plain(match[2].slice(0, custom?.index ?? match[2].length));
    let id = custom?.[1] ?? anchor(name);
    const seen = used.get(id) ?? 0;
    used.set(id, seen + 1);
    if (seen) id = `${id}-${seen}`;
    if (match[1].length === 1) title ||= name;
    else if (match[1].length <= 3 && name) headings.push([name, id]);
  }
  if (!title) return null;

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
  const route = [base, ...parts]
    .join("/")
    .replace(/\/+/g, "/")
    .replace(/^\/|\/$/g, "");
  return [title, route, headings];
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
