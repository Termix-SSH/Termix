#!/usr/bin/env node
// Frame conformance: a fixture plugin uses every browser feature a plugin
// page needs, in a real browser on a real server, and each must work.
//
//   node scripts/frame-conformance/run.mjs
//       stages the fixture and starts the compiled backend on a temp dir
//       (needs the backend output in dist and npm run hostile:ui)
//
// Options: --browsers chromium,firefox (default both), --report <file>
// writes every row as JSON, --ui <dir> the web output (default
// node_modules/hostile-ui), --keep keeps the temp data dir.
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { must } from "../authz/lib/client.mjs";
import { createWorkspace, startServer } from "../authz/lib/server.mjs";
import { finishSetup } from "../hostile/lib/frame.mjs";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const coreDir = path.resolve(here, "../..");
const fixtureDir = path.join(here, "plugin");
const FIXTURE = "frame-conformance";
const BIG = 50 * 1024 * 1024;

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
};
const log = (message) => console.log(`[conformance] ${message}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const PASSWORD = `Conform-${crypto.randomBytes(9).toString("base64url")}!`;
const USER = "conformance";

function compileFixture() {
  const cli = path.join(coreDir, "packages/plugin-sdk/cli/index.mjs");
  const result = spawnSync(process.execPath, [cli, "build"], {
    cwd: fixtureDir,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    throw new Error(`fixture failed:\n${result.stdout}\n${result.stderr}`);
  }
}

function stage(target) {
  const lib = require("../lib/bundled-plugins.cjs");
  const repos = new Map([[FIXTURE, fixtureDir]]);
  // The shell needs a layout and a theme to draw anything.
  for (const name of ["Plugin-Classic-Layout", "Plugin-Classic-Themes"]) {
    const repo = path.join(coreDir, "../Plugins", name);
    if (!fs.existsSync(path.join(repo, "dist"))) continue;
    const { id } = JSON.parse(
      fs.readFileSync(path.join(repo, "manifest.json"), "utf8"),
    );
    repos.set(id, repo);
  }
  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(target, { recursive: true });
  for (const [id, repo] of repos) {
    lib.copyLocalBuild(repo, path.join(target, id));
  }
  const index = lib.buildBundledIndex(
    lib.loadBundledPlugins(coreDir),
    [...repos.keys()],
    "full",
  );
  fs.writeFileSync(
    path.join(target, "bundled-index.json"),
    `${JSON.stringify(index, null, 2)}\n`,
  );
  return target;
}

/** The fixture's tab frame, once its page drew. */
async function fixtureFrame(page) {
  const end = Date.now() + 60_000;
  while (Date.now() < end) {
    const frame = page
      .frames()
      .find(
        (f) =>
          f.url().includes(`/plugin-assets/${FIXTURE}/_frame/`) &&
          f.url().includes("key=tab"),
      );
    if (frame && (await frame.locator("#results").count())) return frame;
    await sleep(500);
  }
  throw new Error("the fixture tab never drew");
}

async function result(frame, key) {
  const end = Date.now() + 10_000;
  while (Date.now() < end) {
    const text = await frame.locator("#results").innerText();
    const found = JSON.parse(text || "{}")[key];
    if (found !== undefined) return found;
    await sleep(200);
  }
  return undefined;
}

export async function runBrowser(browserName, base) {
  const playwright = await import("playwright");
  const browser = await playwright[browserName].launch(
    browserName === "firefox"
      ? {
          // Skips Firefox's own paste prompt, which automation can't click.
          firefoxUserPrefs: {
            "dom.events.testing.asyncClipboard": true,
            "dom.events.asyncClipboard.readText": true,
          },
        }
      : {},
  );
  const context = await browser.newContext({
    acceptDownloads: true,
    viewport: { width: 1400, height: 900 },
  });
  if (browserName === "chromium") {
    await context.grantPermissions(["clipboard-read", "clipboard-write"], {
      origin: base,
    });
  }
  const page = await context.newPage();
  const rows = {};
  const check = async (name, fn) => {
    try {
      const detail = await fn();
      rows[name] = { ok: true, detail: String(detail ?? "") };
    } catch (error) {
      rows[name] = { ok: false, detail: String(error?.message ?? error) };
    }
    log(
      `${browserName} ${rows[name].ok ? "ok  " : "FAIL"} ${name} ${rows[name].detail}`,
    );
  };
  try {
    await page.goto(base);
    await page.locator("#login-user").first().waitFor({ timeout: 60_000 });
    await page.locator("#login-user").first().fill(USER);
    await page.locator("#login-pass").fill(PASSWORD);
    await page.keyboard.press("Enter");
    await finishSetup(page);
    await page
      .locator(
        '[data-rail-item][title="Frame Conformance"], [data-rail-item][aria-label="Frame Conformance"]',
      )
      .first()
      .click({ timeout: 60_000 });
    const frame = await fixtureFrame(page);

    await check("fetch own route", async () => {
      await frame.locator("#fetch").click();
      const got = await result(frame, "fetch");
      if (got !== "true") throw new Error(`got ${got}`);
      return got;
    });

    await check("small download", async () => {
      const download = page.waitForEvent("download", { timeout: 10_000 });
      await frame.locator("#small-download").click();
      const file = await download;
      const size = fs.statSync(await file.path()).size;
      if (size !== 11) throw new Error(`saved ${size} bytes`);
      return file.suggestedFilename();
    });

    await check("big download starts at once", async () => {
      const started = Date.now();
      const download = page.waitForEvent("download", { timeout: 10_000 });
      await frame.locator("#big-download").click();
      const file = await download;
      const after = Date.now() - started;
      if (after > 3000) throw new Error(`save started after ${after} ms`);
      const size = fs.statSync(await file.path()).size;
      if (size !== BIG) throw new Error(`saved ${size} bytes`);
      return `${after} ms`;
    });

    await check("form submit", async () => {
      await frame.locator("#form-field").fill("hello");
      await frame.locator("#form-field").press("Enter");
      const enter = await result(frame, "form");
      if (enter !== "hello") throw new Error(`Enter gave ${enter}`);
      return enter;
    });

    await check("open link", async () => {
      const popup = context.waitForEvent("page", { timeout: 10_000 });
      await frame.locator("#open-link").click();
      const opened = await popup;
      const url = opened.url();
      await opened.close();
      return url;
    });

    await check("clipboard write and read", async () => {
      await frame.locator("#copy").click();
      const copied = await result(frame, "copy");
      if (copied !== "ok") throw new Error(`copy gave ${copied}`);
      await frame.locator("#paste").click();
      const pasted = await result(frame, "paste");
      if (pasted !== "conformance-clip") throw new Error(`read ${pasted}`);
      return pasted;
    });

    await check("toast", async () => {
      await frame.locator("#toast").click();
      await page
        .locator("[data-sonner-toast]")
        .filter({ hasText: "conformance toast" })
        .first()
        .waitFor({ timeout: 5000 });
    });

    await check("select stays open while the window resizes", async () => {
      await frame.locator("#select-trigger").click();
      const list = frame.locator('[role="listbox"]');
      await list.waitFor({ timeout: 5000 });
      await page.setViewportSize({ width: 1400, height: 820 });
      await sleep(500);
      if (!(await list.count())) throw new Error("closed on resize");
      await frame.getByRole("option", { name: "Two" }).click();
      const picked = await result(frame, "select");
      if (picked !== "two") throw new Error(`picked ${picked}`);
      return picked;
    });

    await check("nested own-route frame", async () => {
      const end = Date.now() + 10_000;
      while (Date.now() < end) {
        const nested = frame.childFrames()[0];
        if (nested && (await nested.locator("#nested").count())) {
          return await nested.locator("#nested").innerText();
        }
        await sleep(300);
      }
      throw new Error("the nested page never loaded");
    });

    await check("focus leaves a hidden tab", async () => {
      await frame.locator("#focus-target").click();
      await page.keyboard.press("Control+Shift+BracketLeft");
      await sleep(1000);
      const where = await page.evaluate(() => {
        const active = document.activeElement;
        if (!(active instanceof HTMLIFrameElement)) return "shell";
        return active.checkVisibility() ? "shown frame" : "hidden frame";
      });
      if (where === "hidden frame")
        throw new Error("a hidden frame kept focus");
      return where;
    });
  } catch (error) {
    const rail = await page
      .locator("[data-rail-item]")
      .evaluateAll((items) =>
        items.map((item) => item.getAttribute("title") ?? item.textContent),
      )
      .catch(() => []);
    rows.setup = {
      ok: false,
      detail: `${String(error?.message ?? error)} (rail: ${rail.join(", ")})`,
    };
    log(`${browserName} FAIL setup ${rows.setup.detail.split(/\r?\n/)[0]}`);
    const shot = value("--report");
    if (shot) {
      await page
        .screenshot({ path: `${shot}.${browserName}.png` })
        .catch(() => {});
    }
  } finally {
    await browser.close();
  }
  return rows;
}

async function main() {
  const uiDir = path.resolve(
    value("--ui") ?? path.join(coreDir, "node_modules/hostile-ui"),
  );
  if (!fs.existsSync(path.join(uiDir, "index.html"))) {
    throw new Error(`No web UI in ${uiDir}. Run npm run hostile:ui first.`);
  }
  compileFixture();
  log("fixture ready");
  const workspace = createWorkspace();
  const pluginsDir = stage(
    path.join(coreDir, "node_modules/.cache/frame-conformance"),
  );
  fs.symlinkSync(uiDir, path.join(workspace.workDir, "dist"), "junction");
  const server = await startServer({
    coreDir,
    pluginsDir,
    workDir: workspace.workDir,
    log,
    env: {
      TERMIX_PLUGIN_ALWAYS_ON: FIXTURE,
      TERMIX_FRAME_DIR: path.join(uiDir, "frame"),
    },
  });
  const report = {};
  let failed = 0;
  try {
    await must(server.base, {
      method: "POST",
      path: "/users/create",
      body: { username: USER, password: PASSWORD },
    });
    if (flag("--hold")) {
      log(`holding ${server.base}, login ${USER} / ${PASSWORD}`);
      await new Promise(() => {});
    }
    const browsers = (value("--browsers") ?? "chromium,firefox").split(",");
    for (const name of browsers) {
      report[name] = await runBrowser(name, server.base).catch((error) => ({
        launch: { ok: false, detail: String(error?.message ?? error) },
      }));
      failed += Object.values(report[name]).filter((row) => !row.ok).length;
    }
  } finally {
    await server.stop();
    if (!flag("--keep")) workspace.cleanup();
  }
  const out = value("--report");
  if (out) fs.writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
  log(failed ? `${failed} failed` : "all passed");
  process.exitCode = failed ? 1 : 0;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
