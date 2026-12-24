#!/usr/bin/env node
// Accessibility checks on a throwaway Termix: axe-core on every screen of the
// UI walk, the gallery, sign in and first run, then the keyboard only test.
//
//   npm run build:backend:core && npm run test:a11y [-- --part app,gallery,start,keyboard]
//     [--looks dark,light,high-contrast-dark] [--sizes 1440x900,390x844]
//     [--only settings] [--jobs 3] [--out <dir>] [--app <file>] [--serve <file>]
//
// --serve starts the app, writes its address and key to that file and waits;
// --app uses one started that way. Needs Docker for the SSH host. Fails on any
// serious or critical finding that exceptions.json does not explain.

import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { runAxe } from "./axe.mjs";
import { explain } from "./findings.mjs";
import { walkKeyboard } from "./keyboard.mjs";
import { PASS, USER, startApp } from "./server.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at < 0 ? fallback : process.argv[at + 1];
};
const list = (name, fallback) => arg(name, fallback).split(",");
const PARTS = list("--part", "app,gallery,start,keyboard");
const LOOKS = list("--looks", "dark,light,high-contrast-dark");
const SIZES = list("--sizes", "1440x900,390x844");
const JOBS = Number(arg("--jobs", "3"));
const ONLY = arg("--only", "");
const OUT = path.resolve(
  arg("--out") ?? fs.mkdtempSync(path.join(os.tmpdir(), "termix-a11y-")),
);
const exceptions = JSON.parse(
  fs.readFileSync(path.join(here, "exceptions.json"), "utf8"),
);

const phoneOptions = (size) => {
  const [width, height] = size.split("x").map(Number);
  const phone = width < 768;
  return { viewport: { width, height }, hasTouch: phone, isMobile: phone };
};

async function pool(jobs, work) {
  const waiting = [...jobs];
  await Promise.all(
    Array.from({ length: JOBS }, async () => {
      while (waiting.length) await work(waiting.shift());
    }),
  );
}

async function appPart(app) {
  const out = path.join(OUT, "app");
  await new Promise((done, fail) => {
    const child = spawn(
      process.execPath,
      [
        path.join(here, "../ui-walk.mjs"),
        "--states",
        ...["--url", app.url, "--api", app.api, "--out", out],
        ...["--looks", LOOKS.join(), "--sizes", SIZES.join()],
        ...["--user", USER, "--pass", PASS, "--jobs", String(JOBS)],
        ...[
          "--axe",
          createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
        ],
        ...(ONLY ? ["--only", ONLY] : []),
      ],
      {
        stdio: ["ignore", "ignore", "inherit"],
        env: { ...process.env, TERMIX_API_KEY: app.key },
      },
    );
    child.once("error", fail);
    child.once("exit", (code) =>
      code === 2 ? fail(new Error("the UI walk stopped")) : done(),
    );
  });
  const report = JSON.parse(
    fs.readFileSync(path.join(out, "report.json"), "utf8"),
  );
  // The border and overlap faults of the walk belong to the Lab run.
  return report.map((r) => ({
    screen: r.id,
    look: r.look,
    size: r.size,
    failed: r.stepError ?? r.errors[0],
    findings: r.a11y ?? [],
  }));
}

const GALLERY_OPENS = [
  "",
  "menu",
  "dialog",
  "confirm",
  "select",
  "tooltip",
  "toast",
  "side",
  "edit",
];

/** The first pages of a run on CI now and then stay blank, so try twice. */
async function openGallery(page, url) {
  const waiting = new Set();
  page.on("request", (r) => waiting.add(r.url()));
  page.on("requestfinished", (r) => waiting.delete(r.url()));
  const open = async () => {
    await page.goto(url);
    await page.locator("[data-gallery-root]").waitFor({ timeout: 30_000 });
  };
  await open().catch(async () => {
    console.log(
      `blank  ${url}, waiting for ${[...waiting].join(" ") || "nothing"}`,
    );
    waiting.clear();
    await open();
  });
}

async function galleryPart(app, browser) {
  const jobs = LOOKS.flatMap((look) =>
    SIZES.flatMap((size) => [
      ...GALLERY_OPENS.map((open) => ({ look, size, open, state: "full" })),
      ...["empty", "loading", "error"].map((state) => ({
        look,
        size,
        open: "",
        state,
      })),
    ]),
  ).filter((j) => !ONLY || `gallery-${j.open || j.state}`.startsWith(ONLY));
  const results = [];
  await pool(jobs, async ({ look, size, open, state }) => {
    const context = await browser.newContext(phoneOptions(size));
    const page = await context.newPage();
    const result = {
      screen: `gallery-${open || state}`,
      look,
      size,
      findings: [],
    };
    results.push(result);
    try {
      const query = new URLSearchParams({ look, state, ...(open && { open }) });
      await openGallery(page, `${app.url}/?gallery&${query}`);
      await page.waitForTimeout(800);
      result.findings = await runAxe(page);
    } catch (error) {
      result.failed = String(error.message).split("\n")[0];
    }
    await context.close();
  });
  return results;
}

/** Making the first account, first run, then signing in, on an empty server. */
async function startPart(browser) {
  const results = [];
  const app = await startApp({ fresh: true });
  try {
    const check = async (page, screen) => {
      for (const look of LOOKS.filter((l) => l === "dark" || l === "light")) {
        await page.emulateMedia({ colorScheme: look });
        for (const size of SIZES) {
          await page.setViewportSize(phoneOptions(size).viewport);
          await page.waitForTimeout(300);
          results.push({ screen, look, size, findings: await runAxe(page) });
          await page.screenshot({
            path: path.join(OUT, `${look}-${size}-${screen}.png`),
          });
        }
      }
    };
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(app.url);
    await page.locator("input[type=password]").first().waitFor();
    await check(page, "first-account");
    await page.locator("input:not([type=password])").first().fill(USER);
    for (const box of await page.locator("input[type=password]").all())
      await box.fill(PASS);
    await page.keyboard.press("Enter");
    await page.locator("[data-slot=first-run]").waitFor({ timeout: 60_000 });
    await check(page, "first-run");
    await context.close();
    const again = await (await browser.newContext()).newPage();
    await again.goto(app.url);
    await again.locator("input[type=password]").waitFor();
    await check(again, "sign-in");
    await again.locator("input:not([type=password])").first().fill(USER);
    await again.locator("input[type=password]").fill("wrong");
    await again.keyboard.press("Enter");
    await again.locator("[data-sonner-toast]").first().waitFor();
    await check(again, "sign-in-error");
  } catch (error) {
    results.push({
      screen: "start",
      look: "",
      size: "",
      failed: String(error.message).split("\n")[0],
      findings: [],
    });
  } finally {
    await app.stop();
  }
  return results;
}

async function main() {
  const serve = arg("--serve");
  const given = arg("--app");
  fs.mkdirSync(OUT, { recursive: true });
  const app = given
    ? JSON.parse(fs.readFileSync(given, "utf8"))
    : await startApp({ fresh: false });
  if (serve) {
    fs.writeFileSync(serve, JSON.stringify(app), { mode: 0o600 });
    console.log(`${app.url} is up, sign in as ${USER} / ${PASS}`);
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
      process.once(signal, () => app.stop().then(() => process.exit(0)));
    return;
  }
  const browser = await chromium.launch();
  const results = [];
  let failed = false;
  try {
    // Keyboard steps add and change things, so they run last.
    if (PARTS.includes("app")) results.push(...(await appPart(app)));
    if (PARTS.includes("gallery"))
      results.push(...(await galleryPart(app, browser)));
    if (PARTS.includes("start")) results.push(...(await startPart(browser)));
    if (PARTS.includes("keyboard"))
      failed = !(await walkKeyboard(browser, app, { USER, PASS, OUT }));
  } finally {
    await browser.close();
    if (!given) await app.stop();
  }
  fs.writeFileSync(
    path.join(OUT, "a11y.json"),
    JSON.stringify(results, null, 2),
  );
  const { lines, bad } = explain(results, exceptions);
  console.log(lines.join("\n"));
  console.log(`${results.length} views checked, ${bad} problems. ${OUT}`);
  if (bad || failed) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(2);
});
