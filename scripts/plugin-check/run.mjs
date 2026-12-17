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

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  fs.mkdirSync(path.join(opts.out, "shots"), { recursive: true });

  let server = null;
  let workspace = null;
  let base = opts.url;
  let api = opts.api ?? opts.url;
  let user = opts.user;
  let pass = opts.pass;
  let staged = null;

  if (opts.start) {
    const uiDir = path.join(coreDir, "node_modules/hostile-ui");
    if (!fs.existsSync(path.join(uiDir, "index.html")))
      throw new Error(`No web UI in ${uiDir}. Run npm run hostile:ui first.`);
    workspace = createWorkspace();
    const pluginsDir = path.join(workspace.workDir, "plugins");
    staged = stage(
      opts.localPlugins,
      opts.all ? null : opts.plugins,
      pluginsDir,
    );
    log(`staged ${staged.length} plugins`);
    fs.symlinkSync(uiDir, path.join(workspace.workDir, "dist"), "junction");
    server = await startServer({
      coreDir,
      pluginsDir,
      workDir: workspace.workDir,
      log,
      env: { TERMIX_FRAME_DIR: path.join(uiDir, "frame") },
    });
    base = api = server.base;
    user = "plugin-check";
    pass = `Check-${crypto.randomBytes(9).toString("base64url")}!`;
    await must(api, {
      method: "POST",
      path: "/users/create",
      body: { username: user, password: pass },
    });
  }
  if (!user || !pass) throw new Error("Pass --user and --pass");

  const results = [];
  const turnedOn = [];
  let identity = null;
  let browser;
  let savedGrid;
  let createdHost;
  let toolMenus = {};
  try {
    identity = { id: user, token: (await login(api, user, pass)).token };
    let list = await must(api, { path: "/plugins", identity });
    const targets = list
      .filter((p) => p.source !== "builtin" && p.state !== "retired")
      .filter((p) => (opts.all ? true : opts.plugins.includes(p.id)))
      .filter((p) => !staged || staged.includes(p.id));
    const expected = opts.plugins ?? staged ?? [];
    const absent = expected.filter(
      (id) => !targets.some((plugin) => plugin.id === id),
    );
    if (absent.length || !targets.length) {
      throw new Error(
        `No installed target for ${absent.join(", ") || "this run"}`,
      );
    }
    for (const p of targets.filter((p) => !p.enabled)) {
      const res = await call(api, {
        method: "PATCH",
        path: `/plugins/${p.id}/state`,
        identity,
        body: { enabled: true },
      });
      if (res.status !== 200) log(`could not turn on ${p.id}: ${res.status}`);
      else turnedOn.push(p.id);
    }
    list = await waitForPlugins(
      api,
      identity,
      targets.map((p) => p.id),
    );
    log(`checking ${targets.length} plugins`);

    let hostId = null;
    if (opts.host) {
      const body = JSON.parse(fs.readFileSync(opts.host, "utf8"));
      const { toolMenus: menus, pluginSettings, ...details } = body;
      toolMenus = menus ?? {};
      if (body.id) {
        hostId = Number(body.id);
      } else {
        const created = await must(api, {
          method: "POST",
          path: "/host/db/host",
          identity,
          body: details,
        });
        hostId = createdHost = created.id;
        for (const [id, values] of Object.entries(pluginSettings ?? {})) {
          await must(api, {
            method: "PUT",
            path: `/plugins/${id}/settings/host/${hostId}`,
            identity,
            body: values,
          });
        }
      }
    } else if (opts.start) {
      hostId = (
        await must(api, {
          method: "POST",
          path: "/host/db/host",
          identity,
          body: {
            name: "plugin-check",
            ip: "127.0.0.1",
            port: 22,
            username: "check",
            authType: "password",
            password: "check",
          },
        })
      ).id;
    }
    const hosts = await must(api, { path: "/host/db/host", identity });
    const host = (Array.isArray(hosts) ? hosts : (hosts.hosts ?? [])).find(
      (h) => Number(h.id) === Number(hostId),
    );
    const prefsBefore = await call(api, { path: "/ui-preferences", identity });
    if (prefsBefore.status !== 200)
      throw new Error("Could not read dashboard preferences");
    savedGrid =
      prefsBefore.json?.preferences?.overrides?.["plugin:classic-layout"]
        ?.dashboardGrid ?? null;

    const { chromium } = await import("playwright");
    browser = await chromium.launch();
    let bucket = null;
    const note = (kind, text, url) => {
      if (!bucket || isNoise(text)) return;
      const owner = pluginOfUrl(url) ?? pluginOfUrl(text);
      if (owner && owner !== bucket.id) return;
      if (!owner && !text.includes(bucket.id)) {
        bucket.core.push(`${kind}: ${text.slice(0, 200)}`);
        return;
      }
      bucket.errors.push(`${kind}: ${text.replace(/\s+/g, " ").slice(0, 200)}`);
    };
    // A fresh context per plugin keeps one renderer from growing for hours.
    let context = null;
    let page = null;
    let signedIn;
    const openPage = async () => {
      await context?.close();
      context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        storageState: signedIn,
      });
      page = await context.newPage();
      page.on("console", (m) => {
        if (m.type() === "error") note("console", m.text(), m.location()?.url);
      });
      page.on("pageerror", (e) => note("page error", String(e.message), ""));
      page.on("response", (r) => {
        if (r.status() >= 400 && pluginOfUrl(r.url()) === bucket?.id)
          bucket.failed.push(`${r.status()} ${new URL(r.url()).pathname}`);
      });
    };

    await openPage();
    await page.goto(base);
    await shellReady(page, path.join(opts.out, "shell.png"), { user, pass });
    signedIn = await context.storageState();
    log("signed in");

    for (const summary of targets) {
      const id = summary.id;
      const now = list.find((p) => p.id === id) ?? summary;
      const locale = await pluginLocale(api, identity, id);
      const s = surfacesOf(now, locale);
      const result = {
        id,
        name: now.name,
        version: now.version,
        state: now.state,
        lastError: now.lastError ?? null,
        needsUpdate: !!now.needsUpdate,
        surfaces: [],
        core: [],
      };
      log(
        `${id}: ${s.pages.length} pages, ${s.hostTools.length} tools, ${s.cards.length} cards`,
      );
      if (now.state !== "active") {
        Object.assign(result, grade(result));
        results.push(result);
        continue;
      }
      await call(api, {
        method: "PUT",
        path: "/ui-preferences",
        identity,
        body: {
          overrides: {
            "plugin:classic-layout": {
              dashboardGrid: s.cards.length ? cardGrid(s.cards) : null,
            },
          },
        },
      });
      await openPage();
      bucket = { id, errors: [], failed: [], core: [] };
      await page.goto(base);
      await shellReady(page, path.join(opts.out, "shell.png"), { user, pass });
      await sleep(1500);
      result.core.push(
        ...[...bucket.errors, ...bucket.failed, ...bucket.core].map(
          (e) => `on load: ${e}`,
        ),
      );
      bucket = null;

      const check = async (
        kind,
        label,
        open,
        { frames = true, expected = 1 } = {},
      ) => {
        await page.keyboard.press("Escape");
        bucket = { id, errors: [], failed: [], core: [] };
        const surface = { kind, label };
        try {
          await open();
          if (frames) {
            const seen = await settle(page, id, opts.wait);
            Object.assign(surface, seen);
            if (
              seen.outcome === "drew" &&
              !(await frameContent(page, id, expected))
            )
              surface.outcome = "empty";
          } else {
            await sleep(1500);
            const crashed = await page
              .locator("[data-testid=plugin-crash]")
              .filter({ visible: true })
              .count();
            surface.outcome = crashed ? "crashed" : "drew";
          }
          await sleep(opts.settle);
        } catch (error) {
          surface.outcome = "skipped";
          surface.detail = String(error?.message ?? error).split("\n")[0];
        }
        const shot = `${id}-${kind}-${label}`.replace(/[^a-z0-9-]+/gi, "_");
        await page
          .screenshot({ path: path.join(opts.out, "shots", `${shot}.png`) })
          .catch(() => {});
        surface.errors = [...new Set(bucket.errors)].slice(0, 5);
        surface.failed = [...new Set(bucket.failed)].slice(0, 5);
        result.core.push(...bucket.core);
        bucket = null;
        result.surfaces.push(surface);
        log(
          `  ${kind} ${label}: ${surface.outcome}${surface.detail ? ` (${surface.detail})` : ""}`,
        );
      };

      if (s.cards.length) {
        await check(
          "cards",
          s.cards.map((c) => c.label).join(" + "),
          () =>
            findAndRun(page, "Dashboard", '[data-find-item="page-dashboard"]'),
          { expected: s.cards.length },
        );
      }
      for (const p of s.pages) {
        await check("page", p.label, () =>
          findAndRun(page, p.label, '[data-find-item^="page-"]', p.label),
        );
      }
      if (host && s.hostTools.length) {
        for (const tool of s.hostTools) {
          await check("tool", tool.label, async () => {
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
            const labels = toolMenus[id]?.[tool.id] ?? [tool.label];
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
          });
        }
      }
      if (!host) {
        for (const tool of s.hostTools)
          result.surfaces.push({
            kind: "tool",
            label: tool.label,
            outcome: "skipped",
            detail: "No test host supplied",
          });
      }
      if (s.settings) {
        await check(
          "settings",
          now.name,
          async () => {
            await findAndRun(page, "Settings", '[data-find-item="settings"]');
            await page
              .getByRole("listbox", { name: "Places" })
              .getByText(now.name, { exact: true })
              .first()
              .click({ timeout: 5000 });
          },
          { frames: false },
        );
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
      results.push(result);
      log(`${id}: ${result.verdict}`);
    }
  } finally {
    if (createdHost && !server) {
      await call(api, {
        method: "DELETE",
        path: `/host/db/host/${createdHost}`,
        identity,
      });
    }
    if (savedGrid !== undefined && !server) {
      await call(api, {
        method: "PUT",
        path: "/ui-preferences",
        identity,
        body: {
          overrides: { "plugin:classic-layout": { dashboardGrid: savedGrid } },
        },
      });
    }
    await browser?.close().catch(() => {});
    // A server that was already running gets its plugins back as they were.
    if (!server && identity) {
      for (const id of turnedOn) {
        await call(api, {
          method: "PATCH",
          path: `/plugins/${id}/state`,
          identity,
          body: { enabled: false },
        });
      }
    }
    await server?.stop();
    if (workspace && !opts.keep) workspace.cleanup();
  }
  fs.writeFileSync(
    path.join(opts.out, "report.json"),
    `${JSON.stringify(results, null, 2)}\n`,
  );
  fs.writeFileSync(path.join(opts.out, "report.md"), toMarkdown(results));
  const broken = results.filter((r) => r.verdict === "broken").length;
  log(`${results.length} checked, ${broken} broken. Report in ${opts.out}`);
  process.exitCode = broken ? 1 : 0;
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
