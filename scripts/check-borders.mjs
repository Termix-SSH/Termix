#!/usr/bin/env node
/**
 * Reads the lines and backgrounds a page really draws and fails on anything
 * against the border rules (src/ui/components/README.md): a line color that
 * is not the line token or a state, another line width, two lines within
 * 3 px, a line stopping short of a corner, an area on the wrong background,
 * two neighboring areas with no line between them, a float without its box
 * line, shadows used as lines or outside menus and dialogs, square corners
 * on a boxed part, a float or a filled control, a field on its own
 * background color, and menu labels that don't line up.
 *
 *   node scripts/check-borders.mjs --url <url> [--size 1440x900] [--zoom 1.25]
 *   node scripts/check-borders.mjs --gallery http://localhost:5173
 *   node scripts/check-borders.mjs --self-test
 *
 * Options: --scroll walks the page's main scroll box from top to bottom,
 * --shots <dir> saves a picture of each page checked, --dark or --light
 * sets the color scheme the browser reports, --match <text> runs only the
 * gallery runs whose label has the text (like "390x844" or "open=toast").
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { analyzeBoxes, extractBoxes } from "./lib/borders-core.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(here, "__fixtures__", "borders");

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}
const flag = (name) => process.argv.includes(name);

function parseSize(text) {
  const m = /^(\d+)x(\d+)$/.exec(text || "");
  if (!m) throw new Error(`bad size ${text}, use like 1440x900`);
  return { width: Number(m[1]), height: Number(m[2]) };
}

async function settle(page) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      ),
  );
}

/** Rules about theme colors, which forced colors replaces. */
const FORCED_SKIP = new Set([
  "line-color",
  "background",
  "field-background",
  "area-background",
  "shadow",
]);

/** The biggest scroll box on the page, or null. */
function findScroller() {
  let best = null;
  let most = 40;
  for (const el of document.querySelectorAll("*")) {
    const style = getComputedStyle(el);
    if (!/(auto|scroll)/.test(style.overflowY)) continue;
    const extra = el.scrollHeight - el.clientHeight;
    if (extra > most) {
      most = extra;
      best = el;
    }
  }
  if (best) best.setAttribute("data-check-borders-scroller", "");
  return !!best;
}

async function checkPage(page, { scroll, shot, forced }) {
  const faults = [];
  const take = async () => {
    const data = await page.evaluate(extractBoxes);
    const found = analyzeBoxes(data);
    // The system picks the colors there, so only shapes are judged.
    faults.push(
      ...(forced ? found.filter((f) => !FORCED_SKIP.has(f.kind)) : found),
    );
  };
  await take();
  if (shot) await page.screenshot({ path: shot });
  if (scroll && (await page.evaluate(findScroller))) {
    for (let step = 0; step < 60; step++) {
      const moved = await page.evaluate(() => {
        const el = document.querySelector("[data-check-borders-scroller]");
        const before = el.scrollTop;
        el.scrollTop = before + el.clientHeight * 0.8;
        return el.scrollTop !== before;
      });
      if (!moved) break;
      await settle(page);
      await take();
    }
  }
  const seen = new Set();
  return faults.filter((f) => {
    const key = `${f.kind}|${f.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function openPage(browser, url, { size, zoom = 1, scheme, forced }) {
  const context = await browser.newContext({
    viewport: {
      width: Math.round(size.width / zoom),
      height: Math.round(size.height / zoom),
    },
    deviceScaleFactor: zoom,
    colorScheme: scheme,
    forcedColors: forced ? "active" : "none",
    reducedMotion: "no-preference",
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await settle(page);
  return { page, context, errors };
}

function report(label, faults) {
  if (!faults.length) {
    console.log(`ok    ${label}`);
    return;
  }
  console.log(`FAIL  ${label}: ${faults.length} faults`);
  for (const f of faults.slice(0, 40))
    console.log(`      ${f.kind}: ${f.message}`);
  if (faults.length > 40) console.log(`      and ${faults.length - 40} more`);
}

async function runOne(browser, url, options) {
  const { page, context, errors } = await openPage(browser, url, options);
  if (options.waitFor) {
    await page.waitForSelector(options.waitFor, { timeout: 20_000 });
    await settle(page);
  }
  if (options.extraWait) await page.waitForTimeout(options.extraWait);
  const faults = await checkPage(page, options);
  for (const message of errors) faults.push({ kind: "page-error", message });
  await context.close();
  return faults;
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
const GALLERY_SIZES = ["1440x900", "1024x700", "390x844"];
// The built-in theme presets, by their file names.
const PRESETS = fs
  .readdirSync(path.join(here, "../src/ui/theme/presets"))
  .filter((name) => name.endsWith(".json"))
  .map((name) => name.slice(0, -5))
  .sort();

/** Every look, size and open part of the gallery, plus zoom and states. */
function galleryRuns(base) {
  const run = (label, params, size, more) => ({
    label,
    url: `${base.replace(/\/$/, "")}/?gallery&${params}`,
    size: parseSize(size),
    scroll: true,
    ...more,
  });
  // Open parts float over the first screen; one walk per size is enough for
  // the rest.
  const withOpen = (label, params, size, open) =>
    open
      ? run(`${label} open=${open}`, `${params}&open=${open}`, size, {
          scroll: false,
          extraWait: open === "tooltip" ? 700 : 200,
        })
      : run(label, params, size);
  const looks = ["dark", "light"];
  const bothSizes = ["1440x900", "390x844"];

  const parts = [...looks, "stress"].flatMap((look) =>
    GALLERY_SIZES.flatMap((size) =>
      GALLERY_OPENS.map((open) =>
        withOpen(`${look} ${size}`, `look=${look}`, size, open),
      ),
    ),
  );
  const zoomed = looks.flatMap((look) =>
    [1.25, 1.5].map((zoom) =>
      run(`${look} 1440x900 zoom ${zoom}`, `look=${look}`, "1440x900", {
        zoom,
      }),
    ),
  );
  const states = looks.flatMap((look) =>
    ["empty", "loading", "error"].flatMap((state) =>
      bothSizes.map((size) =>
        run(
          `${look} ${size} layouts state=${state}`,
          `look=${look}&only=layouts&state=${state}`,
          size,
          { extraWait: state === "loading" ? 400 : 0 },
        ),
      ),
    ),
  );
  const presets = PRESETS.flatMap((preset) =>
    bothSizes.map((size) =>
      run(`preset ${preset} ${size}`, `look=${preset}`, size),
    ),
  );
  const densities = ["compact", "roomy"].map((density) =>
    run(
      `dark 1440x900 density=${density}`,
      `look=dark&density=${density}`,
      "1440x900",
    ),
  );
  const rightToLeft = looks.flatMap((look) =>
    GALLERY_SIZES.flatMap((size) =>
      (size === "1440x900" ? GALLERY_OPENS : [""]).map((open) =>
        withOpen(`rtl ${look} ${size}`, `look=${look}&dir=rtl`, size, open),
      ),
    ),
  );
  // Windows high contrast.
  const forcedColors = looks.flatMap((look) =>
    bothSizes.map((size) =>
      run(`forced-colors ${look} ${size}`, `look=${look}`, size, {
        scheme: look,
        forced: true,
      }),
    ),
  );
  return [
    ...parts,
    ...zoomed,
    ...states,
    ...presets,
    ...densities,
    ...rightToLeft,
    ...forcedColors,
  ];
}

async function selfTest(browser) {
  const expect = {
    "good.html": null,
    "black-line.html": "line-color",
    "double-line.html": "double-line",
    "missing-line.html": "missing-line",
    "square-box.html": "square-corner",
    "flat-field.html": "field-background",
    "menu-align.html": "menu-align",
  };
  let ok = true;
  for (const [file, kind] of Object.entries(expect)) {
    const url = `file://${path.join(FIXTURES, file)}`;
    const faults = await runOne(browser, url, { size: parseSize("1024x700") });
    const pass = kind
      ? faults.some((f) => f.kind === kind)
      : faults.length === 0;
    console.log(
      `${pass ? "ok  " : "FAIL"}  ${file}: ${kind ? `expects ${kind}, ` : "expects none, "}found ${
        faults.map((f) => f.kind).join(", ") || "none"
      }`,
    );
    if (!pass) {
      ok = false;
      for (const f of faults) console.log(`      ${f.kind}: ${f.message}`);
    }
  }
  return ok;
}

async function main() {
  const browser = await chromium.launch();
  let failed = false;
  try {
    if (flag("--self-test")) {
      failed = !(await selfTest(browser));
    } else {
      const shots = arg("--shots");
      if (shots) fs.mkdirSync(shots, { recursive: true });
      const scheme = flag("--light")
        ? "light"
        : flag("--dark")
          ? "dark"
          : undefined;
      const gallery = arg("--gallery");
      const match = arg("--match");
      const runs = gallery
        ? galleryRuns(gallery).filter(
            (run) => !match || run.label.includes(match),
          )
        : [
            {
              label: arg("--url"),
              url: arg("--url"),
              size: parseSize(arg("--size", "1440x900")),
              zoom: Number(arg("--zoom", "1")),
              scroll: flag("--scroll"),
            },
          ];
      if (!runs[0]?.url)
        throw new Error("give --url, --gallery or --self-test");
      for (const run of runs) {
        const shot = shots
          ? path.join(shots, `${run.label.replace(/[^\w.=-]+/g, "_")}.png`)
          : undefined;
        const faults = await runOne(browser, run.url, {
          ...run,
          scheme: run.scheme ?? scheme,
          shot,
          waitFor: gallery ? "[data-gallery-root]" : undefined,
        });
        report(run.label, faults);
        if (faults.length) failed = true;
      }
    }
  } finally {
    await browser.close();
  }
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(2);
});
