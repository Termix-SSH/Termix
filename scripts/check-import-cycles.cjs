#!/usr/bin/env node
/**
 * No file may import itself back through other files. Type imports, dynamic
 * imports and require() count too: a cycle of types still ties two files
 * together. Tests, the frozen plugin kit and build output are left alone.
 *
 * eslint's import/no-cycle does the same but takes far longer.
 */

const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "..");
const ROOTS = ["src", "electron", "packages/plugin-sdk/src"];
const SKIP = new Set(["node_modules", "dist", "tests", "wasm"]);
const SOURCE = /\.(tsx?|[cm]?js)$/;
const ALIASES = [
  ["@/types", "src/types"],
  ["@/", "src/ui/"],
];
const EXTENSIONS = [".ts", ".tsx", ".d.ts", ".cjs", ".mjs", ".js"];

function walk(dir, out) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP.has(entry.name)) walk(full, out);
    } else if (SOURCE.test(entry.name) && !/\.test\./.test(entry.name)) {
      out.add(full);
    }
  }
  return out;
}

/** The file one import points at, or null for a package. */
function resolve(spec, from, files, root) {
  let base;
  if (spec.startsWith(".")) {
    base = path.resolve(path.dirname(from), spec);
  } else {
    const alias = ALIASES.find(
      ([name]) => spec === name || spec.startsWith(name.replace(/\/?$/, "/")),
    );
    if (!alias) return null;
    base = path.join(root, alias[1], spec.slice(alias[0].length));
  }
  // The backend names its .ts files .js.
  const stem = base.replace(/\.([cm]?)js$/, "");
  const candidates = [
    base,
    ...(stem === base ? [] : [`${stem}.ts`, `${stem}.tsx`, `${stem}.cts`]),
    ...EXTENSIONS.map((extension) => base + extension),
    ...EXTENSIONS.map((extension) => path.join(base, `index${extension}`)),
  ];
  return candidates.find((candidate) => files.has(candidate)) ?? null;
}

/** Every source file and the source files it imports. */
function importGraph(root = ROOT) {
  const files = new Set();
  for (const dir of ROOTS) walk(path.join(root, dir), files);
  const graph = new Map();
  for (const file of [...files].sort()) {
    const { importedFiles } = ts.preProcessFile(
      fs.readFileSync(file, "utf8"),
      true,
      true,
    );
    const targets = importedFiles
      .map((imported) => resolve(imported.fileName, file, files, root))
      .filter(Boolean);
    graph.set(file, [...new Set(targets)]);
  }
  return graph;
}

/** Groups of files that all reach each other (Tarjan, without recursion). */
function tangles(graph) {
  const index = new Map();
  const low = new Map();
  const open = [];
  const isOpen = new Set();
  const found = [];
  const visit = (node, work) => {
    index.set(node, index.size);
    low.set(node, index.get(node));
    open.push(node);
    isOpen.add(node);
    work.push({ node, next: 0 });
  };
  const close = (node) => {
    const group = open.splice(open.indexOf(node));
    for (const member of group) isOpen.delete(member);
    if (group.length > 1 || graph.get(node).includes(node)) found.push(group);
  };

  for (const start of graph.keys()) {
    if (index.has(start)) continue;
    const work = [];
    visit(start, work);
    while (work.length) {
      const frame = work[work.length - 1];
      const target = graph.get(frame.node)[frame.next++];
      if (target === undefined) {
        work.pop();
        const parent = work[work.length - 1]?.node;
        if (parent) {
          low.set(parent, Math.min(low.get(parent), low.get(frame.node)));
        }
        if (low.get(frame.node) === index.get(frame.node)) close(frame.node);
      } else if (!index.has(target)) {
        visit(target, work);
      } else if (isOpen.has(target)) {
        low.set(frame.node, Math.min(low.get(frame.node), index.get(target)));
      }
    }
  }
  return found;
}

/** The shortest way from the first file of a tangle back to itself. */
function shortestCycle(graph, group) {
  const members = new Set(group);
  const start = [...group].sort()[0];
  const queue = [[start]];
  const seen = new Set();
  while (queue.length) {
    const trail = queue.shift();
    for (const target of graph.get(trail[trail.length - 1])) {
      if (target === start) return [...trail, start];
      if (members.has(target) && !seen.has(target)) {
        seen.add(target);
        queue.push([...trail, target]);
      }
    }
  }
  return group;
}

/** One cycle per tangle, as repo relative paths. */
function findCycles(root = ROOT) {
  const graph = importGraph(root);
  return tangles(graph).map((group) =>
    shortestCycle(graph, group).map((file) =>
      path.relative(root, file).replaceAll("\\", "/"),
    ),
  );
}

module.exports = { findCycles, importGraph };

if (require.main === module) {
  const cycles = findCycles();
  if (cycles.length) {
    console.error(
      "Import cycles (type imports count). Move what both sides need into a file that imports neither:",
    );
    for (const cycle of cycles) console.error(`  ${cycle.join("\n    -> ")}`);
    process.exit(1);
  }
  console.log("ok  no import cycles");
}
