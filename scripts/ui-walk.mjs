#!/usr/bin/env node
/**
 * Walks every screen of a running Termix in each look and size, saves a
 * picture of each and runs the border checker (scripts/lib/borders-core.mjs)
 * on it. Used for the whole app walk and by the Lab.
 *
 *   TERMIX_API_KEY=... node scripts/ui-walk.mjs --url http://localhost:5173 \
 *     --api http://localhost:30001 --out /tmp/walk [--looks dark,light,stress] \
 *     [--sizes 1440x900,1024x700,390x844] [--only dashboard,settings] \
 *     [--host Testing] [--user test --pass test123] [--plugins] \
 *     [--axe node_modules/axe-core/axe.min.js] [--browser firefox] \
 *     [--jobs 4] [--lang ar] [--states] [--forced-colors]
 *
 * The API key must belong to the walking user: the walk sets that user's
 * theme for each look and puts the old one back at the end. --plugins adds
 * every page under the Pages menu > Plugin pages. --axe runs that axe-core file
 * on each screen, --states adds the dialogs and menus of ui-walk/states.mjs. --jobs opens that many screens at once. --browser picks chromium, firefox or webkit. --lang walks in that
 * language code (locales/languages.json); screen steps stay written in English. --forced-colors walks with the
 * system's forced colors on. Anything the page
 * policy blocks or reports is a fault too: walk a built app to check that, the
 * dev server sends no policy. Text drawn over other text is an "overlap" fault. Writes report.json and
 * report.md to --out. Exit 1 when any screen has a fault or a page error.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import playwright from "playwright";
import {
  analyzeBoxes,
  extractBoxes,
  FORCED_SKIP,
} from "./lib/borders-core.mjs";
import { findOverlaps, textBoxesScript } from "./lib/overlap-core.mjs";
import { translatePage } from "./ui-walk/translate.mjs";
import { SCREENS } from "./ui-walk/screens.mjs";
import { STATES } from "./ui-walk/states.mjs";
import { runAxe } from "./a11y/axe.mjs";
import { openTwice } from "./a11y/open-twice.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}
const flag = (name) => process.argv.includes(name);

const BASE = arg("--url", "http://localhost:5173").replace(/\/$/, "");
const API = arg("--api", "http://localhost:30001").replace(/\/$/, "");
const OUT = path.resolve(arg("--out", "ui-walk-out"));
const LOOKS = arg("--looks", "dark,light,stress").split(",");
const SIZES = arg("--sizes", "1440x900,1024x700,390x844").split(",");
const ONLY = arg("--only", "");
const HOST = arg("--host", "Testing");
const USER = arg("--user", "test");
const PASS = arg("--pass", "test123");
const AXE = arg("--axe", "");
const JOBS = Number(arg("--jobs", "1"));
const BROWSER = arg("--browser", "chromium");
// Holds the date still, so two walks of the same data can be compared.
const CLOCK = arg("--clock", "");
const LANG = arg("--lang", "");
const FORCED = flag("--forced-colors") ? { forcedColors: "active" } : {};

/** A button row scrolls with no scrollbar, so what runs past it is lost. */
function clippedRows() {
  return [
    ...document.querySelectorAll(
      '[data-slot="action-row"], [data-slot="form-action-row"]',
    ),
  ]
    .filter((row) => row.checkVisibility() && row.clientWidth > 0)
    .filter((row) => row.scrollWidth > row.clientWidth + 2)
    .map((row) => ({
      kind: "clipped-row",
      message: `a button row cuts off ${row.scrollWidth - row.clientWidth}px: "${row.textContent.trim().slice(0, 80)}"`,
    }));
}

function crashedParts() {
  return [...document.querySelectorAll('[data-testid="plugin-crash"]')].map(
    (box) => ({
      kind: "crash",
      message: `a part of ${box.dataset.plugin} crashed`,
    }),
  );
}
const KEY = process.env.TERMIX_API_KEY;

async function api(method, route, body) {
  const res = await fetch(`${API}${route}`, {
    method,
    headers: {
      Authorization: `Bearer ${KEY}`,
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${method} ${route}: ${res.status}`);
  return res.status === 204 ? null : res.json().catch(() => null);
}

const stress = JSON.parse(
  fs.readFileSync(
    path.join(here, "../src/ui/theme/test-themes/stress.json"),
    "utf8",
  ),
);
async function setLook(look) {
  if (look === "stress") {
    await api("PUT", "/user-preferences/look/own", { theme: stress });
    await api("PUT", "/user-preferences", { themeId: "own" });
  } else {
    await api("PUT", "/user-preferences", { themeId: look });
  }
}

async function settle(page, ms = 300) {
  await page.waitForLoadState("networkidle", { timeout: 1200 }).catch(() => {});
  await page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      ),
  );
  if (ms) await page.waitForTimeout(ms);
}

async function setLanguage(context) {
  if (LANG)
    await context.addInitScript(
      (lang) => localStorage.setItem("i18nextLng", lang),
      LANG,
    );
}

async function login(browser, size) {
  const context = await browser.newContext({ viewport: size });
  const page = await context.newPage();
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("aside, input[type=password]", {
    timeout: 120_000,
  });
  if (await page.locator("input[type=password]").count()) {
    await page.locator("input:not([type=password])").first().fill(USER);
    await page.locator("input[type=password]").fill(PASS);
    await page.locator("input[type=password]").press("Enter");
    await page.waitForSelector("aside", { timeout: 120_000 });
  }
  const state = await context.storageState();
  await context.close();
  return state;
}

function parseSize(text) {
  const [width, height] = text.split("x").map(Number);
  return { width, height };
}

/** Helpers the screen steps use. */
function helpers(page, phone) {
  const h = {
    phone,
    host: HOST,
    page,
    async home() {
      const frame = "aside, [data-area=frame]";
      // Only the accessibility run: a blank page of a real server is a fault.
      if (AXE) await openTwice(page, BASE, frame);
      else {
        await page.goto(BASE, { waitUntil: "domcontentloaded" });
        await page.waitForSelector(frame, { timeout: 60_000 });
      }
      await settle(page, 800);
    },
    /** Opens the phone menu when the sidebar is hidden. */
    async sidebar() {
      if (!phone) return;
      if (await page.locator("aside").first().isVisible()) return;
      await page
        .locator("header")
        .getByRole("button", { name: "Back", exact: true })
        .click();
      await page.locator("aside").first().waitFor();
    },
    async moreMenu() {
      await page
        .getByRole("button", { name: "Pages", exact: true })
        .first()
        .click();
    },
    async find(query, option) {
      await h.sidebar();
      const box = page.getByPlaceholder("Find anything").first();
      await box.click();
      await box.fill(query);
      await settle(page, 300);
      const want = page
        .locator("[role=option]")
        .filter({ hasText: option ?? query })
        .first();
      await want.click();
      await settle(page, 600);
    },
    async morePage(name) {
      await h.moreMenu();
      await settle(page, 200);
      await page
        .locator("[data-area=float]")
        .getByText(name, { exact: true })
        .first()
        .click();
      await settle(page, 800);
    },
    async openHost(name = HOST) {
      await h.sidebar();
      const box = page.getByPlaceholder("Find anything").first();
      await box.click();
      await box.fill(name);
      await settle(page, 400);
      const exact = page.getByText(name, { exact: true });
      // Touch shows every row's tray, so use the tray of this host's row.
      const row = page
        .locator("aside [data-host-id]")
        .filter({ has: exact })
        .first();
      await page
        .locator("aside")
        .getByText(name, { exact: true })
        .first()
        .click();
      // On touch a host with several protocols opens its tray first.
      if (phone && (await page.locator("aside").first().isVisible()))
        await row
          .getByTitle(/^(Terminal|RDP)$/)
          .first()
          .click();
      await settle(page, 1500);
    },
    async tool(name) {
      const tab = page.getByRole("tab", { name, exact: true });
      if (await tab.count()) await tab.first().click();
      else {
        await page.getByRole("button", { name: "More tools" }).first().click();
        await settle(page, 200);
        await page.getByRole("menuitem", { name }).first().click();
      }
      await settle(page, 1500);
    },
    async click(text, opts = {}) {
      await page
        .getByText(text, { exact: opts.exact ?? true })
        .first()
        .click();
      await settle(page, opts.wait ?? 400);
    },
    async button(name) {
      await page.getByRole("button", { name }).first().click();
      await settle(page, 400);
    },
    async settings(place) {
      await h.find(place, place);
    },
  };
  return h;
}

async function walkOne(browser, state, look, sizeText, screen) {
  const size = parseSize(sizeText);
  const phone = size.width < 768;
  const context = await browser.newContext({
    storageState: state,
    viewport: size,
    hasTouch: phone,
    // Firefox has no mobile mode.
    isMobile: phone && BROWSER !== "firefox",
    colorScheme: look.endsWith("light") ? "light" : "dark",
    ...FORCED,
    bypassCSP: Boolean(AXE),
  });
  await setLanguage(context);
  let page = await context.newPage();
  if (LANG) page = translatePage(page, LANG);
  if (CLOCK) await page.clock.setFixedTime(new Date(CLOCK));
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message.slice(0, 300)));
  // The boundary around a feature catches these, so no page error is raised.
  page.on("console", (m) => {
    if (m.text().includes("crashed while rendering")) {
      errors.push(m.text().slice(0, 600));
    }
  });
  const csp = new Set();
  await page.exposeBinding("reportPolicyFault", (_source, text) =>
    csp.add(text),
  );
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) =>
      window.reportPolicyFault(
        `${e.disposition} ${e.effectiveDirective} ${e.blockedURI} ${e.sourceFile}:${e.lineNumber} ${e.sample}`,
      ),
    );
  });
  const h = helpers(page, phone);
  let stepError = null;
  try {
    await h.home();
    if (screen.run) await screen.run(h);
    await settle(page, screen.wait ?? 300);
    await page.waitForFunction(
      ({ look, content, lang, signedOut }) => {
        const root = document.documentElement;
        return (
          (!lang || root.lang === lang) &&
          root.classList.contains(look.endsWith("light") ? "light" : "dark") &&
          (look !== "stress" ||
            signedOut ||
            root.style.getPropertyValue("--tmx-content").trim() === content)
        );
      },
      {
        look,
        content: stress.tokens.content,
        lang: LANG,
        signedOut: screen.signedOut,
      },
      { timeout: 10000 },
    );
  } catch (e) {
    stepError = String(e.message || e)
      .split("\n")[0]
      .slice(0, 300);
  }
  const shot = path.join(OUT, `${look}-${sizeText}-${screen.id}.png`);
  // Playwright adds a style tag for a picture, which WebKit reports too.
  const policyFaults = [...csp];
  await page.screenshot({ path: shot });
  let faults = [];
  try {
    faults = analyzeBoxes(await page.evaluate(extractBoxes));
    // The system picks the colors there, so only shapes are judged.
    if (FORCED.forcedColors) {
      faults = faults.filter((f) => !FORCED_SKIP.has(f.kind));
    }
    faults.push(...findOverlaps(await page.evaluate(textBoxesScript)));
    faults.push(...(await page.evaluate(clippedRows)));
    faults.push(...(await page.evaluate(crashedParts)));
  } catch (e) {
    faults = [{ kind: "checker", message: String(e.message || e) }];
  }
  let a11y;
  if (AXE) {
    try {
      a11y = await runAxe(page, AXE);
    } catch (e) {
      a11y = [
        { id: "axe-failed", impact: "serious", help: String(e.message || e) },
      ];
    }
  }
  for (const message of policyFaults) faults.push({ kind: "csp", message });
  const seen = new Set();
  faults = faults.filter((f) => {
    const k = `${f.kind}|${f.message}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  await context.close();
  return {
    look,
    size: sizeText,
    id: screen.id,
    shot,
    faults,
    errors,
    stepError,
    a11y,
  };
}

async function pluginScreens(browser, state) {
  const context = await browser.newContext({
    storageState: state,
    viewport: { width: 1440, height: 900 },
    ...FORCED,
  });
  await setLanguage(context);
  let page = await context.newPage();
  if (LANG) page = translatePage(page, LANG);
  const h = helpers(page, false);
  await h.home();
  await h.moreMenu();
  await settle(page, 300);
  const names = await page.evaluate(() => {
    const float = document.querySelector("[data-area=float]");
    if (!float) return [];
    const text = float.innerText.split("\n").map((s) => s.trim());
    const at = text.indexOf("Plugin pages");
    return at < 0 ? [] : text.slice(at + 1).filter(Boolean);
  });
  await context.close();
  return names.map((name) => ({
    id: `plugin-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    plugin: true,
    run: (x) => x.morePage(name),
    wait: 2000,
  }));
}

async function main() {
  if (!KEY) throw new Error("set TERMIX_API_KEY to the walking user's key");
  fs.mkdirSync(OUT, { recursive: true });
  const before = await api("GET", "/user-preferences/look");
  // The Lab maps its test host names through AUDIT_BROWSER_ARGS.
  const browser = await playwright[BROWSER].launch({
    args: JSON.parse(process.env.AUDIT_BROWSER_ARGS ?? "[]"),
  });
  let state;
  let screens = flag("--states") ? [...SCREENS, ...STATES] : SCREENS;
  try {
    state = await login(browser, parseSize("1440x900"));
    if (flag("--plugins"))
      screens = screens.concat(await pluginScreens(browser, state));
  } catch (error) {
    await browser.close();
    throw error;
  }
  if (ONLY) {
    const want = ONLY.split(",");
    screens = screens.filter((s) => want.some((w) => s.id.startsWith(w)));
  }
  const results = [];
  fs.writeFileSync(path.join(OUT, "progress.jsonl"), "");
  try {
    for (const look of LOOKS) {
      await setLook(look);
      for (const size of SIZES) {
        const waiting = screens.filter(
          (s) => !s.sizes || s.sizes.includes(size),
        );
        const walkNext = async () => {
          const screen = waiting.shift();
          if (!screen) return;
          const r = await walkOne(browser, state, look, size, screen);
          results.push(r);
          fs.appendFileSync(
            path.join(OUT, "progress.jsonl"),
            JSON.stringify(r) + "\n",
          );
          const bad = r.faults.length + r.errors.length + (r.stepError ? 1 : 0);
          console.log(
            `${bad ? "FAIL" : "ok  "}  ${look} ${size} ${screen.id}${
              r.stepError ? `  step: ${r.stepError}` : ""
            }${r.faults.length ? `  ${r.faults.length} faults` : ""}${
              r.errors.length ? `  ${r.errors.length} page errors` : ""
            }`,
          );
          await walkNext();
        };
        await Promise.all(Array.from({ length: JOBS }, walkNext));
      }
    }
  } finally {
    await browser.close();
    if (before?.own)
      await api("PUT", "/user-preferences/look/own", { theme: before.own });
    else
      await api("PUT", "/user-preferences/look/own", { theme: null }).catch(
        () => {},
      );
    await api("PUT", "/user-preferences", { themeId: before?.themeId ?? null });
  }
  fs.writeFileSync(
    path.join(OUT, "report.json"),
    JSON.stringify(results, null, 2),
  );
  const lines = ["# UI walk", ""];
  for (const r of results) {
    const bad = r.faults.length || r.errors.length || r.stepError;
    if (!bad) continue;
    lines.push(`## ${r.look} ${r.size} ${r.id}`, "");
    if (r.stepError) lines.push(`- step: ${r.stepError}`);
    for (const e of r.errors) lines.push(`- page error: ${e}`);
    for (const f of r.faults.slice(0, 30))
      lines.push(`- ${f.kind}: ${f.message}`);
    for (const v of r.a11y ?? [])
      lines.push(`- a11y ${v.impact}: ${v.id} (${v.nodes?.length ?? 1})`);
    lines.push("");
  }
  const failed = results.filter(
    (r) => r.faults.length || r.errors.length || r.stepError,
  ).length;
  lines.push(`${results.length} pictures, ${failed} with problems.`);
  fs.writeFileSync(path.join(OUT, "report.md"), lines.join("\n") + "\n");
  console.log(`${results.length} pictures, ${failed} with problems. ${OUT}`);
  if (failed) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 2;
});
