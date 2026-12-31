#!/usr/bin/env node
// Plugin check: opens every page, host tool, dashboard card and settings
// page of each plugin in a real browser and reports what broke.
//
//   node scripts/plugin-check/run.mjs --start --local-plugins ../Plugins --all
//       stages the built plugins, starts the compiled backend on a temp dir
//       (needs the backend in dist and npm run hostile:ui)
//   node scripts/plugin-check/run.mjs --url http://localhost:5173 \
//       --api http://localhost:30001 --user test --pass test123 --all
//       checks a server that is already running
//
// Options: --plugin a,b (or --all), --host <file.json> a host body to create
// (or {"id": 9} to use one), --out <dir> for report.json, report.md and
// screenshots, --wait <ms> per surface, --settle <ms> to catch late errors,
// --keep keeps the temp data dir.
// A host fixture may also carry pluginSettings[pluginId] (host settings to
// save) and toolMenus[pluginId][tabId] (the menu labels to follow when a host
// tool opens from a submenu or has a saved name).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { call, must } from "../authz/lib/client.mjs";
import { createWorkspace, startServer } from "../authz/lib/server.mjs";
import { login } from "../authz/lib/seed.mjs";
import {
  cardGrid,
  grade,
  isNoise,
  parseArgs,
  pluginOfUrl,
  surfacesOf,
  toMarkdown,
  withDependencies,
} from "./lib.mjs";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const coreDir = path.resolve(here, "../..");
const log = (message) => console.log(`[plugin-check] ${message}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function stage(parents, wanted, target) {
  const lib = require("../lib/bundled-plugins.cjs");
  const builds = new Map();
  for (const parent of parents) {
    for (const [id, repo] of lib.findLocalPluginBuilds(path.resolve(parent)))
      builds.set(id, repo);
  }
  const ids = withDependencies(wanted ?? [...builds.keys()], builds);
  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(target, { recursive: true });
  for (const id of ids)
    lib.copyLocalBuild(builds.get(id), path.join(target, id));
  return ids;
}

async function waitForPlugins(api, identity, ids) {
  const end = Date.now() + 180_000;
  let list = [];
  while (Date.now() < end) {
    list = await must(api, { path: "/plugins", identity });
    const pending = list.filter(
      (p) => ids.includes(p.id) && ["loading", "starting"].includes(p.state),
    );
    if (!pending.length) return list;
    await sleep(2000);
  }
  return list;
}

async function pluginLocale(api, identity, id) {
  const res = await call(api, {
    path: `/plugin-assets/${id}/locales/en.json`,
    identity,
  });
  return res.status === 200 ? res.json : null;
}

/** Waits for the plugin's view to draw, fail or say why it can't. */
async function settle(page, id, wait) {
  const end = Date.now() + wait;
  let last = { outcome: "missing", detail: "nothing appeared" };
  while (Date.now() < end) {
    const seen = await page.evaluate((plugin) => {
      const shown = (el) => el.getClientRects().length > 0;
      const mine = (sel) =>
        [...document.querySelectorAll(sel)].filter(
          (el) =>
            shown(el) && (!el.dataset.plugin || el.dataset.plugin === plugin),
        );
      // A crash of anything on the view counts, a built-in one too.
      const crash = [
        ...document.querySelectorAll("[data-testid=plugin-crash]"),
      ].find(shown);
      if (crash)
        return {
          outcome: "crashed",
          detail:
            crash.dataset.plugin === plugin
              ? ""
              : `${crash.dataset.plugin} crashed`,
        };
      if (mine("[data-testid=frame-not-responding]").length)
        return { outcome: "not-responding" };
      const frames = [
        ...document.querySelectorAll(`iframe[data-plugin-frame="${plugin}"]`),
      ].filter((f) => shown(f) && f.dataset.frameRole !== "background");
      const loading = frames.filter((f) =>
        f.parentElement?.hasAttribute("data-frame-loading"),
      );
      if (frames.length && !loading.length)
        return { outcome: "drew", frames: frames.length };
      const holder = mine("[data-testid=plugin-view-placeholder]")[0];
      if (holder)
        return {
          outcome: "placeholder",
          status: holder.dataset.status,
          detail: holder.innerText.replace(/\s+/g, " ").slice(0, 200),
        };
      return { outcome: frames.length ? "loading" : "missing" };
    }, id);
    if (seen.outcome === "drew" || seen.outcome === "crashed") return seen;
    // A placeholder while the plugin starts turns into the view.
    last = seen;
    await sleep(500);
  }
  return last;
}

/** Whether the plugin's frames have anything in them. */
async function frameContent(page, id, expected) {
  let drawn = 0;
  for (const frame of page.frames()) {
    if (!frame.url().includes(`/plugin-assets/${id}/_frame/`)) continue;
    const element = await frame.frameElement().catch(() => null);
    if (
      !element ||
      !(await element.isVisible()) ||
      (await element.getAttribute("data-frame-role")) === "background"
    )
      continue;
    const size = await frame
      .evaluate(
        () =>
          document.body.innerText.trim().length +
          document.body.querySelectorAll("svg,canvas,img,input,button,table")
            .length,
      )
      .catch(() => 0);
    if (size) drawn++;
  }
  return drawn >= expected;
}

/** Past the first run screens to the shell with its search box. */
async function shellReady(page, shot, login) {
  const userBox = page.locator("#login-user").filter({ visible: true });
  const skip = page
    .getByRole("button", { name: /^(Skip setup|Not now)$/ })
    .filter({ visible: true });
  const find = page.getByLabel("Find anything").filter({ visible: true });
  const end = Date.now() + 120_000;
  while (Date.now() < end) {
    if (login && (await userBox.count())) {
      await userBox.first().fill(login.user);
      await page.locator("#login-pass").fill(login.pass);
      await page.locator("#login-pass").press("Enter");
      await sleep(3000);
    } else if (await skip.count()) {
      await skip
        .first()
        .click({ timeout: 5000 })
        .catch(() => {});
    } else if (await find.count()) return;
    await sleep(500);
  }
  if (shot) await page.screenshot({ path: shot }).catch(() => {});
  throw new Error("The shell did not load");
}

/** The search box, opening it first when the sidebar is folded. */
async function findBox(page) {
  const input = page
    .locator('input[aria-label="Find anything"]')
    .filter({ visible: true });
  if (!(await input.count())) {
    await page.locator('button[aria-label="Find anything"]').first().click();
  }
  return input.first();
}

async function findAndRun(page, query, itemSelector, exactText) {
  const box = await findBox(page);
  await box.fill("");
  await box.fill(query);
  let item = page.locator(itemSelector);
  if (exactText) item = item.filter({ hasText: exactText });
  await item.first().waitFor({ timeout: 5000 });
  await item.first().click();
  await box.fill("", { timeout: 500 }).catch(() => {});
}

/** Stages the plugins and starts the compiled backend on a temp dir. */
async function startOwnServer(opts) {
  const uiDir = path.join(coreDir, "node_modules/hostile-ui");
  if (!fs.existsSync(path.join(uiDir, "index.html")))
    throw new Error(`No web UI in ${uiDir}. Run npm run hostile:ui first.`);
  const workspace = createWorkspace();
  const pluginsDir = path.join(workspace.workDir, "plugins");
  const staged = stage(
    opts.localPlugins,
    opts.all ? null : opts.plugins,
    pluginsDir,
  );
  log(`staged ${staged.length} plugins`);
  fs.symlinkSync(uiDir, path.join(workspace.workDir, "dist"), "junction");
  const server = await startServer({
    coreDir,
    pluginsDir,
    workDir: workspace.workDir,
    log,
    env: { TERMIX_FRAME_DIR: path.join(uiDir, "frame") },
  });
  const user = "plugin-check";
  const pass = `Check-${crypto.randomBytes(9).toString("base64url")}!`;
  await must(server.base, {
    method: "POST",
    path: "/users/create",
    body: { username: user, password: pass },
  });
  return { server, workspace, staged, base: server.base, user, pass };
}

function pickTargets(list, opts, staged) {
  const targets = list
    .filter((p) => p.source !== "builtin" && p.state !== "retired")
    .filter((p) => (opts.all ? true : opts.plugins.includes(p.id)))
    .filter((p) => !staged || staged.includes(p.id));
  const absent = (opts.plugins ?? staged ?? []).filter(
    (id) => !targets.some((plugin) => plugin.id === id),
  );
  if (absent.length || !targets.length) {
    throw new Error(
      `No installed target for ${absent.join(", ") || "this run"}`,
    );
  }
  return targets;
}

async function turnOn(api, identity, targets, undo) {
  for (const p of targets.filter((p) => !p.enabled)) {
    const res = await call(api, {
      method: "PATCH",
      path: `/plugins/${p.id}/state`,
      identity,
      body: { enabled: true },
    });
    if (res.status !== 200) log(`could not turn on ${p.id}: ${res.status}`);
    else undo.turnedOn.push(p.id);
  }
}

const CHECK_HOST = {
  name: "plugin-check",
  ip: "127.0.0.1",
  port: 22,
  username: "check",
  authType: "password",
  password: "check",
};

/** The host the tools open on, made from --host or for an own server. */
async function prepareHost(api, identity, opts, undo) {
  if (!opts.host && !opts.start) return { host: undefined, toolMenus: {} };
  const { toolMenus, pluginSettings, ...details } = opts.host
    ? JSON.parse(fs.readFileSync(opts.host, "utf8"))
    : CHECK_HOST;
  let hostId = Number(details.id);
  if (!details.id) {
    const created = await must(api, {
      method: "POST",
      path: "/host/db/host",
      identity,
      body: details,
    });
    hostId = undo.host = created.id;
    for (const [id, values] of Object.entries(pluginSettings ?? {})) {
      await must(api, {
        method: "PUT",
        path: `/plugins/${id}/settings/host/${hostId}`,
        identity,
        body: values,
      });
    }
  }
  const hosts = await must(api, { path: "/host/db/host", identity });
  const host = (Array.isArray(hosts) ? hosts : (hosts.hosts ?? [])).find(
    (h) => Number(h.id) === Number(hostId),
  );
  return { host, toolMenus: toolMenus ?? {} };
}

function putDashboardGrid(api, identity, dashboardGrid) {
  return call(api, {
    method: "PUT",
    path: "/ui-preferences",
    identity,
    body: { overrides: { "plugin:classic-layout": { dashboardGrid } } },
  });
}

async function readDashboardGrid(api, identity) {
  const prefs = await call(api, { path: "/ui-preferences", identity });
  if (prefs.status !== 200)
    throw new Error("Could not read dashboard preferences");
  return (
    prefs.json?.preferences?.overrides?.["plugin:classic-layout"]
      ?.dashboardGrid ?? null
  );
}

/** A server that was already running gets everything back as it was. */
async function putBack(api, identity, undo) {
  if (undo.host) {
    await call(api, {
      method: "DELETE",
      path: `/host/db/host/${undo.host}`,
      identity,
    });
  }
  if (undo.grid !== undefined) await putDashboardGrid(api, identity, undo.grid);
  for (const id of undo.turnedOn) {
    await call(api, {
      method: "PATCH",
      path: `/plugins/${id}/state`,
      identity,
      body: { enabled: false },
    });
  }
}

/** One browser, and what went wrong in it while a plugin was watched. */
class Watcher {
  constructor(browser, base, opts, login) {
    Object.assign(this, { browser, base, opts, login });
    this.bucket = null;
    this.context = null;
    this.page = null;
  }

  watch(id) {
    this.bucket = { id, errors: [], failed: [], core: [] };
  }

  stopWatching() {
    const seen = this.bucket;
    this.bucket = null;
    return seen;
  }

  note(kind, text, url) {
    const { bucket } = this;
    if (!bucket || isNoise(text)) return;
    const owner = pluginOfUrl(url) ?? pluginOfUrl(text);
    if (owner && owner !== bucket.id) return;
    if (!owner && !text.includes(bucket.id)) {
      bucket.core.push(`${kind}: ${text.slice(0, 200)}`);
      return;
    }
    bucket.errors.push(`${kind}: ${text.replace(/\s+/g, " ").slice(0, 200)}`);
  }

  /** A fresh context per plugin keeps one renderer from growing for hours. */
  async openPage() {
    await this.context?.close();
    this.context = await this.browser.newContext({
      viewport: { width: 1440, height: 900 },
      storageState: this.signedIn,
    });
    this.page = await this.context.newPage();
    this.page.on("console", (m) => {
      if (m.type() === "error")
        this.note("console", m.text(), m.location()?.url);
    });
    this.page.on("pageerror", (e) =>
      this.note("page error", String(e.message), ""),
    );
    this.page.on("response", (r) => {
      if (r.status() >= 400 && pluginOfUrl(r.url()) === this.bucket?.id)
        this.bucket.failed.push(`${r.status()} ${new URL(r.url()).pathname}`);
    });
  }

  async load() {
    await this.page.goto(this.base);
    await shellReady(
      this.page,
      path.join(this.opts.out, "shell.png"),
      this.login,
    );
  }

  async signIn() {
    await this.openPage();
    await this.load();
    this.signedIn = await this.context.storageState();
    log("signed in");
  }
}

/** What became of a view that was just opened. */
async function readSurface(page, id, opts, { frames = true, expected = 1 }) {
  if (!frames) {
    await sleep(1500);
    const crashed = await page
      .locator("[data-testid=plugin-crash]")
      .filter({ visible: true })
      .count();
    return { outcome: crashed ? "crashed" : "drew" };
  }
  const seen = await settle(page, id, opts.wait);
  const empty =
    seen.outcome === "drew" && !(await frameContent(page, id, expected));
  return empty ? { ...seen, outcome: "empty" } : seen;
}

/** Opens one view of a plugin and adds how it went to the result. */
async function checkSurface(watcher, result, { kind, label, open, ...what }) {
  const { page, opts } = watcher;
  const { id } = result;
  await page.keyboard.press("Escape");
  watcher.watch(id);
  const surface = { kind, label };
  try {
    await open();
    Object.assign(surface, await readSurface(page, id, opts, what));
    await sleep(opts.settle);
  } catch (error) {
    surface.outcome = "skipped";
    surface.detail = String(error?.message ?? error).split("\n")[0];
  }
  const shot = `${id}-${kind}-${label}`.replace(/[^a-z0-9-]+/gi, "_");
  await page
    .screenshot({ path: path.join(opts.out, "shots", `${shot}.png`) })
    .catch(() => {});
  const seen = watcher.stopWatching();
  surface.errors = [...new Set(seen.errors)].slice(0, 5);
  surface.failed = [...new Set(seen.failed)].slice(0, 5);
  result.core.push(...seen.core);
  result.surfaces.push(surface);
  log(
    `  ${kind} ${label}: ${surface.outcome}${surface.detail ? ` (${surface.detail})` : ""}`,
  );
}

async function openTool(page, host, tool, labels) {
  await findAndRun(page, host.name, `[data-host-id="${host.id}"]`);
  await sleep(1000);
  const tab = page
    .locator('[data-slot="tool-tab"]')
    .filter({ hasText: tool.label });
  if (await tab.count()) {
    await tab.first().click();
    return;
  }
  await page.getByLabel("More tools").first().click();
  for (const label of labels.slice(0, -1)) {
    await page
      .getByRole("menuitem", { name: label, exact: true })
      .hover({ timeout: 5000 });
  }
  const item = page.getByRole("menuitem", {
    name: labels.at(-1),
    exact: true,
  });
  await sleep(500);
  if (!(await item.count()))
    throw new Error("not in the host menu for this host");
  await item.first().click({ timeout: 5000 });
}

async function openPluginSettings(page, name) {
  await findAndRun(page, "Settings", '[data-find-item="settings"]');
  await page
    .getByRole("listbox", { name: "Places" })
    .getByText(name, { exact: true })
    .first()
    .click({ timeout: 5000 });
}

/** Every view of one plugin, as checkSurface takes them. */
function viewsOf(page, plugin, surfaces, host, toolMenus) {
  const { cards, pages, hostTools, settings } = surfaces;
  const views = [];
  if (cards.length) {
    views.push({
      kind: "cards",
      label: cards.map((c) => c.label).join(" + "),
      open: () =>
        findAndRun(page, "Dashboard", '[data-find-item="page-dashboard"]'),
      expected: cards.length,
    });
  }
  for (const p of pages) {
    views.push({
      kind: "page",
      label: p.label,
      open: () =>
        findAndRun(page, p.label, '[data-find-item^="page-"]', p.label),
    });
  }
  for (const tool of host ? hostTools : []) {
    const labels = toolMenus[plugin.id]?.[tool.id] ?? [tool.label];
    views.push({
      kind: "tool",
      label: tool.label,
      open: () => openTool(page, host, tool, labels),
    });
  }
  if (settings) {
    views.push({
      kind: "settings",
      label: plugin.name,
      open: () => openPluginSettings(page, plugin.name),
      frames: false,
    });
  }
  return views;
}

async function checkPlugin(
  watcher,
  plugin,
  { api, identity, host, toolMenus },
) {
  const { id } = plugin;
  const surfaces = surfacesOf(plugin, await pluginLocale(api, identity, id));
  const { cards, pages, hostTools } = surfaces;
  const result = {
    id,
    name: plugin.name,
    version: plugin.version,
    state: plugin.state,
    lastError: plugin.lastError ?? null,
    needsUpdate: !!plugin.needsUpdate,
    surfaces: [],
    core: [],
  };
  log(
    `${id}: ${pages.length} pages, ${hostTools.length} tools, ${cards.length} cards`,
  );
  if (plugin.state !== "active") return Object.assign(result, grade(result));

  await putDashboardGrid(api, identity, cards.length ? cardGrid(cards) : null);
  await watcher.openPage();
  watcher.watch(id);
  await watcher.load();
  await sleep(1500);
  const seen = watcher.stopWatching();
  result.core.push(
    ...[...seen.errors, ...seen.failed, ...seen.core].map(
      (e) => `on load: ${e}`,
    ),
  );

  for (const view of viewsOf(watcher.page, plugin, surfaces, host, toolMenus))
    await checkSurface(watcher, result, view);
  for (const tool of host ? [] : hostTools) {
    result.surfaces.push({
      kind: "tool",
      label: tool.label,
      outcome: "skipped",
      detail: "No test host supplied",
    });
  }

  // Late trouble: the plugin stopped while its views were open.
  const after = (await must(api, { path: "/plugins", identity })).find(
    (p) => p.id === id,
  );
  if (after && after.state !== "active") {
    result.state = after.state;
    result.lastError = after.lastError ?? null;
  }
  result.core = [...new Set(result.core)].slice(0, 10);
  Object.assign(result, grade(result));
  log(`${id}: ${result.verdict}`);
  return result;
}

function writeReport(out, results) {
  fs.writeFileSync(
    path.join(out, "report.json"),
    `${JSON.stringify(results, null, 2)}\n`,
  );
  fs.writeFileSync(path.join(out, "report.md"), toMarkdown(results));
  const broken = results.filter((r) => r.verdict === "broken").length;
  log(`${results.length} checked, ${broken} broken. Report in ${out}`);
  process.exitCode = broken ? 1 : 0;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  fs.mkdirSync(path.join(opts.out, "shots"), { recursive: true });

  const own = opts.start ? await startOwnServer(opts) : null;
  const { base, user, pass } = own ?? {
    base: opts.url,
    user: opts.user,
    pass: opts.pass,
  };
  const api = own ? base : (opts.api ?? opts.url);
  if (!user || !pass) throw new Error("Pass --user and --pass");

  const results = [];
  const undo = { turnedOn: [], host: undefined, grid: undefined };
  let identity = null;
  let browser;
  try {
    identity = { id: user, token: (await login(api, user, pass)).token };
    const targets = pickTargets(
      await must(api, { path: "/plugins", identity }),
      opts,
      own?.staged,
    );
    await turnOn(api, identity, targets, undo);
    const list = await waitForPlugins(
      api,
      identity,
      targets.map((p) => p.id),
    );
    log(`checking ${targets.length} plugins`);
    const { host, toolMenus } = await prepareHost(api, identity, opts, undo);
    undo.grid = await readDashboardGrid(api, identity);

    const { chromium } = await import("playwright");
    browser = await chromium.launch();
    const watcher = new Watcher(browser, base, opts, { user, pass });
    await watcher.signIn();
    for (const target of targets) {
      const plugin = list.find((p) => p.id === target.id) ?? target;
      results.push(
        await checkPlugin(watcher, plugin, { api, identity, host, toolMenus }),
      );
    }
  } finally {
    if (!own && identity) await putBack(api, identity, undo);
    await browser?.close().catch(() => {});
    await own?.server.stop();
    if (own && !opts.keep) own.workspace.cleanup();
  }
  writeReport(opts.out, results);
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 2;
  });
}
