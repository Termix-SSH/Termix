#!/usr/bin/env node
// Times what people feel in the browser, on a server with 5,000 hosts:
//
//   npx tsx scripts/big-database/check.mjs --image <image> --only sqlite --keep
//   node scripts/budgets/feel.mjs --url <the address it printed>
//     --target <container with sshd, user bench> [--network termix-big]
//     [--out feel.json] [--only hosts,sidebar,chart,files,terminal]
//
// Every number is the median of 5 runs, timed inside the page from the click
// or key press to the frame that shows the result:
//
//   terminalOpenMs      the Terminal tab of a host to its prompt, over real SSH
//   keyToScreenMs       a key in the terminal to its letter on screen, with 5
//   keyToScreenP95Ms    terminals open and one printing without end
//   filesFirstRowsMs    a folder with 10,000 files to its first rows
//   filesCompleteMs     the same click to all 10,000 counted in the list
//   hostsOpenMs         the Hosts page to its first row
//   hostsSearchMs       the last letter of a search to the one host it finds
//   hostsScrollFrameMs  the 95th percentile frame while the list scrolls
//   sidebarOpenMs       a sidebar folder of 1,000 hosts to its first rows
//   sidebarSearchMs     the last letter in Find anything to the host
//   sidebarScrollFrameMs
//   chart90DaysMs       a host to its online history of 90 days
//
// WebGL is off, so the terminal draws text the script can read. That is the
// slower way to draw, the one a machine without a GPU gets.

import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import {
  SETUP_BUTTONS,
  limitFailures,
  limitTable,
  median,
  parseArgs,
  percentile,
} from "./lib.mjs";
import { checkTerminals, openTerminals } from "./server.mjs";

const args = parseArgs(process.argv.slice(2));
const base = String(args.url ?? "http://localhost:8080").replace(/\/+$/, "");
const target = String(args.target ?? "target");
const network = String(args.network ?? "termix-big");
const RUNS = 5;
const FILES = 10_000;
const CHART_HOST = "db-0001";
const STAGE = '[data-slot="tab-stage"]';

const docker = (list) =>
  execFileSync("docker", list, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sshName = (run) => `feel-ssh-${run}`;

function prepareTarget() {
  try {
    docker(["network", "connect", network, target]);
  } catch {
    // Already on it.
  }
  docker([
    ...["exec", target, "sh", "-ec"],
    `rm -f /tmp/go; for n in $(seq ${RUNS}); do
       mkdir -p /home/bench/many-$n; cd /home/bench/many-$n
       seq -f "file-%05g.txt" ${FILES} | xargs touch
     done; chown -R bench /home/bench`,
  ]);
  return docker([
    ...["inspect", target, "-f"],
    `{{(index .NetworkSettings.Networks "${network}").IPAddress}}`,
  ]);
}

/** Runs in the page: starts at the next event of a kind, ends when it shows. */
function installTimer() {
  const visible = (element) => element?.checkVisibility();
  const shows = {
    row: ({ text }) =>
      [...document.querySelectorAll('[data-slot="tab-stage"] td')].some(
        (cell) => cell.textContent === text && visible(cell),
      ),
    onlyRow: ({ text }) => {
      const rows = [
        ...document.querySelectorAll('[data-slot="tab-stage"] tbody tr'),
      ].filter((row) => row.textContent && visible(row));
      return rows.length === 1 && rows[0].textContent.includes(text);
    },
    sidebar: ({ text, not }) => {
      const rows = [...document.querySelectorAll("[data-host-id]")];
      return (
        rows.some((row) => row.textContent.includes(text)) &&
        !(not && rows.some((row) => row.textContent.includes(not)))
      );
    },
    terminal: ({ text }) =>
      [...document.querySelectorAll(".xterm-rows")].some(
        (rows) =>
          visible(rows) &&
          rows.textContent.replaceAll("\u00a0", " ").includes(text),
      ),
    prompt: () =>
      [...document.querySelectorAll(".xterm-rows")].some(
        (rows) =>
          visible(rows) &&
          [...rows.children].some((row) => /^\$\s*$/.test(row.textContent)),
      ),
    file: ({ text }) =>
      [...document.querySelectorAll("tr[data-file-path]")].some(
        (row) => row.dataset.filePath.startsWith(text) && visible(row),
      ),
    page: ({ text }) => document.body.textContent.includes(text),
    bars: ({ count }) =>
      [...document.querySelectorAll('[role="img"]')].some(
        (chart) => visible(chart) && chart.childElementCount === count,
      ),
  };
  window.__feel = (event, wants) => {
    let start = 0;
    addEventListener(event, (e) => (start = e.timeStamp), {
      capture: true,
      once: true,
    });
    const times = wants.map(() => null);
    window.__felt = new Promise((resolve) => {
      const look = () => {
        if (start)
          wants.forEach((want, i) => {
            if (times[i] === null && shows[want.kind](want))
              times[i] = performance.now() - start;
          });
        if (times.every((time) => time !== null)) resolve(times);
        else next();
      };
      // Looks right after each frame is drawn, not before the page's own work.
      const drawn = new MessageChannel();
      drawn.port1.onmessage = look;
      const next = () =>
        requestAnimationFrame(() => drawn.port2.postMessage(null));
      next();
    });
  };
}

/** Does the action and returns how long each wanted thing took to show. */
async function feel(page, event, act, ...wants) {
  await page.evaluate(
    ([event, wants]) => window.__feel(event, wants),
    [event, wants],
  );
  await act();
  const late = sleep(15_000).then(() => {
    throw new Error(`Never showed: ${JSON.stringify(wants)}`);
  });
  late.catch(() => {});
  return Promise.race([page.evaluate(() => window.__felt), late]);
}

/** The 95th percentile frame while the wheel turns over an element. */
async function scrollFrames(page, locator) {
  const box = await locator.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 200);
  await page.evaluate(() => {
    window.__frames = [];
    let last = performance.now();
    const next = (now) => {
      window.__frames?.push(now - last);
      last = now;
      if (window.__frames) requestAnimationFrame(next);
    };
    requestAnimationFrame(next);
  });
  for (let i = 0; i < 25; i++) {
    await page.mouse.wheel(0, 900);
    await sleep(16);
  }
  const frames = await page.evaluate(() => {
    const seen = window.__frames;
    window.__frames = null;
    return seen;
  });
  return percentile(frames.slice(1), 95);
}

const goTo = (page, name) =>
  page.getByRole("button", { name, exact: true }).first();
const stageText = (page, text) =>
  page.locator(`${STAGE} td`).getByText(text, { exact: true }).last();

async function searchHosts(page, text) {
  const field = page.locator(STAGE).getByPlaceholder("Search", { exact: true });
  const box = (await field.count())
    ? field.last()
    : page.getByPlaceholder("Search", { exact: true }).last();
  await box.fill(text.slice(0, -1));
  // Search waits for a pause in the typing.
  await sleep(600);
  return box;
}

/** Opens a host's page from the Hosts list. */
async function openHost(page, name) {
  await goTo(page, "Hosts").click();
  const box = await searchHosts(page, name);
  await box.press("End");
  await box.pressSequentially(name.at(-1));
  await stageText(page, name).waitFor();
  return stageText(page, name);
}

async function signIn(page) {
  await page.goto(base);
  await page.locator("#login-user").fill("test");
  await page.locator("#login-pass").fill("budget-pass-123");
  await page.keyboard.press("Enter");
  await page.locator(STAGE).waitFor({ timeout: 60_000 });
  // The setup steps an upgrade shows once, each as it comes up.
  let quiet = 0;
  while (quiet < 8) {
    quiet++;
    for (const name of SETUP_BUTTONS) {
      const button = page.getByRole("button", { name });
      if (!(await button.count())) continue;
      await button
        .first()
        .click({ timeout: 5000 })
        .catch(() => {});
      quiet = 0;
      break;
    }
    await sleep(500);
  }
}

async function addHosts(page, ip) {
  const hosts = await page.evaluate(
    async ([ip, names]) => {
      const added = [];
      for (const name of names) {
        const response = await fetch("/host/db/host", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name,
            ip,
            port: 22,
            username: "bench",
            authType: "password",
            password: "fixture-pass",
            enableTerminal: true,
            enableFileManager: true,
          }),
        });
        if (!response.ok) throw new Error(`Add host: ${response.status}`);
        const { id } = await response.json();
        added.push({ id, ip, port: 22, username: "bench" });
      }
      return added;
    },
    [ip, Array.from({ length: RUNS }, (_, i) => sshName(i + 1))],
  );
  // Accepts each host's key, so the clicks below meet no question.
  await checkTerminals(await openTerminals(page, hosts));
}

async function measureHosts(page, runs) {
  for (let run = 0; run < RUNS; run++) {
    await goTo(page, "Dashboard").click();
    await sleep(300);
    const [open] = await feel(
      page,
      "click",
      () => goTo(page, "Hosts").click(),
      { kind: "row", text: CHART_HOST },
    );
    runs.hostsOpenMs.push(open);
    runs.hostsScrollFrameMs.push(
      await scrollFrames(page, page.locator(`${STAGE} table:visible`).last()),
    );
    const name = `cache-0${run + 1}77`;
    const box = await searchHosts(page, name);
    await box.press("End");
    const [found] = await feel(
      page,
      "keydown",
      () => page.keyboard.press(name.at(-1)),
      { kind: "onlyRow", text: name },
    );
    runs.hostsSearchMs.push(found);
    await box.fill("");
    await sleep(400);
  }
}

async function measureSidebar(page, runs) {
  const find = page.getByPlaceholder("Find anything").first();
  for (let run = 0; run < RUNS; run++) {
    const folder = page.getByText("amsterdam", { exact: true }).first();
    const [open] = await feel(page, "click", () => folder.click(), {
      kind: "sidebar",
      text: "build-0003",
    });
    runs.sidebarOpenMs.push(open);
    const list = page.getByLabel(/^Host list/).first();
    runs.sidebarScrollFrameMs.push(await scrollFrames(page, list));
    await list.evaluate((element) => (element.scrollTop = 0));
    await sleep(200);
    await folder.click();
    const name = `queue-0${run + 1}55`;
    await find.click();
    await find.fill(name.slice(0, -1));
    await sleep(600);
    const [found] = await feel(
      page,
      "keydown",
      () => page.keyboard.press(name.at(-1)),
      { kind: "sidebar", text: name, not: `queue-0${run + 1}50` },
    );
    runs.sidebarSearchMs.push(found);
    await find.fill("");
    await page.keyboard.press("Escape");
    await sleep(400);
  }
}

async function measureChart(page, runs) {
  for (let run = 0; run < RUNS; run++) {
    const row = await openHost(page, CHART_HOST);
    const [chart] = await feel(page, "pointerdown", () => row.dblclick(), {
      kind: "bars",
      count: 90,
    });
    runs.chart90DaysMs.push(chart);
  }
}

async function measureFiles(page, runs) {
  await (await openHost(page, sshName(1))).dblclick();
  await page.getByRole("tab", { name: "Files", exact: true }).first().click();
  for (let run = 1; run <= RUNS; run++) {
    const folder = `/home/bench/many-${run}`;
    const row = page.locator(`tr[data-file-path="${folder}"]`);
    await row.waitFor();
    const [first, complete] = await feel(
      page,
      "pointerdown",
      () => row.dblclick(),
      { kind: "file", text: `${folder}/` },
      { kind: "page", text: `${FILES} items` },
    );
    runs.filesFirstRowsMs.push(first);
    runs.filesCompleteMs.push(complete);
    await page.getByRole("button", { name: "Up", exact: true }).last().click();
  }
}

/** Letters typed one at a time, each timed until it is on screen. */
async function typeLetters(page, times, count) {
  let line = "$ ";
  for (let i = 0; i < count; i++) {
    const letter = "etaoinshrdlu"[i % 12];
    line += letter;
    const [time] = await feel(
      page,
      "keydown",
      () => page.keyboard.press(letter),
      { kind: "terminal", text: line },
    );
    times.push(time);
    await sleep(40);
  }
  await page.keyboard.press("Control+u");
}

async function measureTerminal(page, runs, keys) {
  for (let run = 1; run <= RUNS; run++) {
    await (await openHost(page, sshName(run))).dblclick();
    const tab = page.getByRole("tab", { name: "Terminal", exact: true });
    await tab.first().waitFor();
    const [open] = await feel(page, "click", () => tab.first().click(), {
      kind: "prompt",
    });
    runs.terminalOpenMs.push(open);
    if (run === 1) {
      await page.locator(".xterm:visible").click();
      // Waits for the others to open, so it doesn't slow the opens it times.
      await page.keyboard.type(
        "until [ -e /tmp/go ]; do sleep 0.1; done; while :; do seq 1 2000; sleep 0.01; done\n",
      );
    }
  }
  docker(["exec", target, "touch", "/tmp/go"]);
  await sleep(1000);
  await page.locator(".xterm:visible").click();
  for (let i = 0; i < RUNS; i++) await typeLetters(page, keys, 16);
}

const runs = {
  terminalOpenMs: [],
  filesFirstRowsMs: [],
  filesCompleteMs: [],
  hostsOpenMs: [],
  hostsSearchMs: [],
  hostsScrollFrameMs: [],
  sidebarOpenMs: [],
  sidebarSearchMs: [],
  sidebarScrollFrameMs: [],
  chart90DaysMs: [],
};
const keys = [];
const parts = {
  hosts: measureHosts,
  sidebar: measureSidebar,
  chart: measureChart,
  files: measureFiles,
  terminal: measureTerminal,
};

const ip = prepareTarget();
const browser = await chromium.launch({ args: ["--disable-3d-apis"] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(15_000);
try {
  await page.addInitScript(installTimer);
  await signIn(page);
  await addHosts(page, ip);
  // The page learns about hosts added over the API when it loads.
  await page.reload();
  await page.locator(STAGE).waitFor();
  await sleep(4000);
  for (const [name, part] of Object.entries(parts)) {
    if (args.only && !String(args.only).split(",").includes(name)) continue;
    const began = Date.now();
    await part(page, runs, keys);
    console.error(`${name}: ${Date.now() - began} ms`);
  }
} catch (error) {
  await page.screenshot({ path: "feel-failure.png" }).catch(() => {});
  console.error(error);
  process.exit(1);
} finally {
  if (args.verbose) console.log(JSON.stringify({ runs, keys }));
  await browser.close();
}

const result = Object.fromEntries(
  Object.entries(runs).map(([name, times]) => [
    name,
    times.length ? Math.round(median(times)) : null,
  ]),
);
if (keys.length) {
  result.keyToScreenMs = Math.round(median(keys));
  result.keyToScreenP95Ms = Math.round(percentile(keys, 95));
}
const { feel: limits } = JSON.parse(
  readFileSync(new URL("./budgets.json", import.meta.url), "utf8"),
);
const table = limitTable("What people feel", result, limits);
console.log(table);
if (args.out)
  writeFileSync(String(args.out), `${JSON.stringify(result, null, 2)}\n`);
if (process.env.GITHUB_STEP_SUMMARY)
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${table}\n`);
const failures = limitFailures(result, limits);
if (failures.length && !args.only) {
  console.error(failures.join("\n"));
  process.exit(1);
}
