#!/usr/bin/env node
// tsc only emits .ts files. Built-in features that ship other files next to
// their code (the remote desktop WASM engine, its glue, fonts and the KDC
// worker) get them copied beside the built JS here.

const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const from = path.join(root, "src", "backend", "features");
const to = path.join(root, "dist", "backend", "backend", "features");
const EXTENSIONS = new Set([".wasm", ".ttf", ".mjs", ".js"]);

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (EXTENSIONS.has(path.extname(entry.name))) out.push(full);
  }
  return out;
}

function run(source = from, target = to) {
  const files = walk(source);
  for (const file of files) {
    const dest = path.join(target, path.relative(source, file));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(file, dest);
  }
  return files.length;
}

if (require.main === module) run();

module.exports = { run, source: from, target: to };
