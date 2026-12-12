#!/usr/bin/env node
// Copies the "features" part of core's locale files next to the built
// backend, so built-in features can name their strings on the server
// (operations catalog, assistant, MCP) without the whole UI locale set.

const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const from = path.join(root, "src", "ui", "locales");
const to = path.join(root, "dist", "backend", "backend", "features", "locales");

function copy(source, target) {
  const data = JSON.parse(fs.readFileSync(source, "utf8"));
  const features = data && typeof data === "object" ? data.features : null;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify({ features: features ?? {} })}\n`);
}

function run(target = to) {
  fs.rmSync(target, { recursive: true, force: true });
  copy(path.join(from, "en.json"), path.join(target, "en.json"));
  for (const name of fs.readdirSync(path.join(from, "translated")).sort()) {
    if (!name.endsWith(".json")) continue;
    copy(
      path.join(from, "translated", name),
      path.join(target, "translated", name),
    );
  }
}

if (require.main === module) run();

module.exports = { target: to, run };
