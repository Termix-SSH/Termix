#!/usr/bin/env node
// Authorization matrix: boots core with its plugins, seeds every identity and
// calls every route and socket as each one, then compares with authz.json.
//
//   node scripts/authz/run.mjs                      core table only
//   node scripts/authz/run.mjs --plugin-tables ../Plugins
//   node scripts/authz/run.mjs --plugin ../Plugins/Plugin-Snippets --no-core
//
// Options: --plugins <dir> staged plugins (default dist/plugins),
// --local-plugins <dir> stages every built plugin repo in <dir> for this run,
// --local-plugin <repo> stages one built plugin repo (both repeat),
// --only <text,...> entries whose key contains the text, --keep keeps the
// temp data dir, --report <file> writes the failures as JSON, --seed-only
// stops after seeding.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { createWorkspace, startServer } from "./lib/server.mjs";
import { startFakeSsh } from "./lib/fake-ssh.mjs";
import {
  PASSWORD,
  assertRefused,
  seedFirstBoot,
  seedGuest,
  seedWorld,
} from "./lib/seed.mjs";
import { checkGuest } from "./lib/guest.mjs";
import { coverage, loadTable, runMatrix, runSeed } from "./lib/matrix.mjs";
import { scanCore } from "./lib/inventory.mjs";
import { pluginSource } from "./lib/plugin-source.mjs";

const coreDir = path.resolve(import.meta.dirname, "../..");
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
};
const values = (name) =>
  args.flatMap((arg, index) =>
    arg === name && args[index + 1] ? [args[index + 1]] : [],
  );

const log = (message) => console.log(`[authz] ${message}`);
// Built in features are checked in core's own table, not their old repos.
const builtIn = createRequire(import.meta.url)(
  "../lib/bundled-plugins.cjs",
).builtInFeatureIds();

function pluginTables() {
  const found = [];
  for (const dir of values("--plugin")) found.push(path.resolve(dir));
  const root = value("--plugin-tables");
  if (root) {
    for (const name of fs.readdirSync(root)) {
      if (name.startsWith("Plugin-")) found.push(path.resolve(root, name));
    }
  }
  const tables = [];
  for (const dir of found) {
    const file = path.join(dir, "authz.json");
    const manifest = JSON.parse(
      fs.readFileSync(path.join(dir, "manifest.json"), "utf8"),
    );
    if (builtIn.has(manifest.id)) continue;
    if (!fs.existsSync(file)) {
      tables.push({ missing: true, file, pluginId: manifest.id });
      continue;
    }
    const table = loadTable(file);
    table.pluginId = manifest.id;
    tables.push(table);
  }
  return tables;
}

/**
 * Copies built plugin repos (each with dist/) into the run's own folder, so a
 * run never fights a dev build over dist/plugins.
 */
function stageLocal(parents, repos, workDir) {
  const lib = createRequire(import.meta.url)("../lib/bundled-plugins.cjs");
  // Inside the core checkout: plugins import the SDK from core's node_modules.
  const target = path.join(
    coreDir,
    "node_modules/.cache/authz",
    path.basename(workDir),
  );
  fs.mkdirSync(target, { recursive: true });
  const builds = new Map();
  for (const parent of parents) {
    for (const [id, repo] of lib.findLocalPluginBuilds(path.resolve(parent)))
      builds.set(id, repo);
  }
  for (const repo of repos) {
    const { id } = JSON.parse(
      fs.readFileSync(path.join(repo, "manifest.json"), "utf8"),
    );
    builds.set(id, path.resolve(repo));
  }
  for (const [id, repo] of builds)
    lib.copyLocalBuild(repo, path.join(target, id));
  log(`staged ${builds.size} local plugin build(s)`);
  return target;
}

/** Live routes of built in features, nested ones matched to their entry. */
function builtInRoutes(inventory, table) {
  const keys = Object.keys(table.routes);
  const out = [];
  for (const route of [...inventory.http, ...inventory.ws]) {
    const id = /^\/plugin-(?:api|ws)\/([^/]+)/.exec(route.path)?.[1];
    if (!id || !builtIn.has(id)) continue;
    if (!route.partial) {
      out.push(route);
      continue;
    }
    const prefix = `/plugin-api/${id}`;
    const tail = route.path.slice(prefix.length).replace(/\/+$/, "");
    const match = keys.find((key) => {
      const [method, keyPath] = key.split(" ");
      return (
        method === route.method &&
        keyPath.startsWith(`${prefix}/`) &&
        keyPath.replace(/\/+$/, "").endsWith(tail)
      );
    });
    out.push(
      match ? { method: route.method, path: match.split(" ")[1] } : route,
    );
  }
  return out;
}

/** Reads core's table and the plugins', with what is wrong in them. */
function loadTables(problems) {
  const tables = [];
  let core = null;
  if (!flag("--no-core")) {
    const table = loadTable(path.join(coreDir, "authz.json"));
    problems.push(...table.problems.map((p) => `core: ${p}`));
    const { rows, unresolved } = scanCore(coreDir);
    for (const route of unresolved)
      problems.push(`core: route with no known mount: ${route}`);
    core = { table, rows };
    tables.push(table);
  }
  for (const table of pluginTables()) {
    if (table.missing)
      problems.push(`${table.pluginId}: no authz.json at ${table.file}`);
    else {
      problems.push(...table.problems.map((p) => `${table.pluginId}: ${p}`));
      tables.push(table);
    }
  }
  return { tables, core };
}

/**
 * First boot with the admin, then a restart: plugins turned on after boot
 * need one to be in the inventory. Plugins that start on first use are
 * started now, so their sockets are listed too.
 */
async function startSeeded(options, tables) {
  const first = await startServer(options);
  try {
    await seedFirstBoot(first.base, log);
  } finally {
    await first.stop();
  }
  return startServer({
    ...options,
    env: {
      TERMIX_PLUGIN_ALWAYS_ON: tables
        .map((table) => table.pluginId)
        .filter(Boolean)
        .join(","),
    },
  });
}

/** Routes without an entry, and entries without a route. */
function checkCoverage(inventory, tables, core) {
  const problems = [];
  if (core) {
    // Built in features build some routes and sockets at runtime, so
    // the live list is added to the static scan.
    const served = builtInRoutes(inventory, core.table);
    problems.push(
      ...coverage(core.table, [...core.rows, ...served]).map(
        (p) => `core: ${p}`,
      ),
    );
  }
  for (const table of tables.filter((t) => t.pluginId)) {
    const served = [...inventory.http, ...inventory.ws].filter(
      (route) =>
        route.path.startsWith(`/plugin-api/${table.pluginId}/`) ||
        route.path === `/plugin-api/${table.pluginId}` ||
        route.path.startsWith(`/plugin-ws/${table.pluginId}/`),
    );
    if (served.length === 0 && Object.keys(table.routes).length > 0) {
      problems.push(
        `${table.pluginId}: plugin serves nothing, is it staged and on?`,
      );
    }
    problems.push(
      ...coverage(table, served, { pluginId: table.pluginId }).map(
        (p) => `${table.pluginId}: ${p}`,
      ),
    );
  }
  return problems;
}

/** The guest needs a live terminal and session sharing. */
const canShare = (inventory) =>
  inventory.ws.some(
    (route) => route.path === "/plugin-ws/ssh-terminal/terminal",
  ) &&
  inventory.http.some((route) =>
    route.path.startsWith("/plugin-api/session-sharing/"),
  );

async function waitForExpiry(base, expired) {
  const wait = (expired.readyAt ?? 0) - Date.now();
  if (wait > 0) {
    log(`waiting ${Math.ceil(wait / 1000)}s for the idle session to expire`);
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
  await assertRefused(base, expired, "expired");
}

/** Prints what is wrong and sets the exit code. */
function report(problems, failures) {
  const file = value("--report");
  if (file)
    fs.writeFileSync(file, JSON.stringify({ problems, failures }, null, 2));

  for (const problem of problems) console.log(`MISSING  ${problem}`);
  const byKey = Map.groupBy(failures, (failure) => failure.key);
  for (const [key, list] of byKey) {
    console.log(`FAIL     ${key}`);
    for (const failure of list)
      console.log(`           ${failure.identity}: ${failure.why}`);
  }
  const total = problems.length + failures.length;
  log(
    total === 0
      ? "matrix green"
      : `${problems.length} coverage problem(s), ${failures.length} failing cell(s) in ${byKey.size} entr(ies)`,
  );
  process.exitCode = total === 0 ? 0 : 1;
}

async function main() {
  const problems = [];
  const { tables, core } = loadTables(problems);
  const workspace = createWorkspace();
  const source = pluginSource({
    coreDir,
    local: values("--local-plugins"),
    localOne: values("--local-plugin"),
    plugins: value("--plugins"),
  });
  const pluginsDir = source.dir
    ? source.dir
    : stageLocal(source.local, source.localOne, workspace.workDir);
  const ssh = await startFakeSsh({ username: "authz", password: PASSWORD });
  let server;
  const failures = [];
  let closeGuest = () => {};
  try {
    server = await startSeeded(
      { coreDir, pluginsDir, workDir: workspace.workDir, log },
      tables,
    );
    const inventory = server.inventory();
    problems.push(...checkCoverage(inventory, tables, core));

    const world = await seedWorld(server.base, {
      ssh: { port: ssh.port, username: "authz", password: PASSWORD },
      log,
    });
    world.sshPort = ssh.port;
    const sharing = canShare(inventory);
    if (sharing) closeGuest = await seedGuest(server.base, world, log);
    for (const table of tables) {
      const found = await runSeed(server.base, table, world, log);
      problems.push(...found.map((p) => `${table.pluginId ?? "core"}: ${p}`));
    }

    if (!flag("--seed-only")) {
      await waitForExpiry(server.base, world.ids.expired);
      const only = value("--only")?.split(",");
      failures.push(
        ...(await runMatrix(server.base, tables, world, { only, log })),
      );
      if (sharing)
        failures.push(...(await checkGuest(server.base, world, ssh)));
    }
  } finally {
    closeGuest();
    await server?.stop().catch(() => {});
    await ssh.stop().catch(() => {});
    if (flag("--keep")) log(`kept ${workspace.workDir}`);
    else {
      workspace.cleanup();
      if (!source.dir) fs.rmSync(pluginsDir, { recursive: true, force: true });
    }
  }
  report(problems, failures);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
