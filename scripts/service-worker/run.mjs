#!/usr/bin/env node
// Runs the service worker of a production build in Chromium: the server
// stopped, a gateway error, offline, an update to a new build, a pushed
// message, the icon shortcuts and all of it again under a base path.
//
//   npm run build && npm run test:sw [-- --screenshots <dir>]

import { fileURLToPath } from "node:url";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { startServer } from "../authz/lib/server.mjs";

const core = fileURLToPath(new URL("../..", import.meta.url));
const work = fs.mkdtempSync(path.join(os.tmpdir(), "termix-sw-"));
fs.mkdirSync(path.join(work, "plugins"));
// The server looks for the built app next to where it runs, as in the image.
fs.symlinkSync(path.join(core, "dist"), path.join(work, "dist"), "junction");
const at = process.argv.indexOf("--screenshots");
const shots = at === -1 ? null : path.resolve(process.argv[at + 1]);
if (shots) fs.mkdirSync(shots, { recursive: true });
const shot = (page, name) =>
  shots ? page.screenshot({ path: path.join(shots, `${name}.png`) }) : null;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// waitForFunction returns at once for an async check, so this polls.
async function poll(page, fn, timeout = 30_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await page.evaluate(fn);
    if (value) return value;
    await sleep(500);
  }
  return null;
}
const results = [];
const check = (name, ok, extra = "") => {
  results.push(ok);
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${extra ? ` | ${extra}` : ""}`);
};

const start = () =>
  startServer({
    coreDir: core,
    pluginsDir: path.join(work, "plugins"),
    workDir: work,
    log: () => {},
  });

// A reverse proxy in front, optionally under a base path, like the image.
let server = await start();
let backend = new URL(server.base);
let gatewayDown = false;

function proxy(base) {
  const sockets = new Set();
  const app = http.createServer((req, res) => {
    if (base && req.url === base) {
      res.writeHead(301, { Location: `${base}/` }).end();
      return;
    }
    if (base && !req.url.startsWith(`${base}/`)) {
      res.writeHead(404).end();
      return;
    }
    if (gatewayDown) {
      res.writeHead(502, { "Content-Type": "text/html" }).end("bad gateway");
      return;
    }
    const headers = { ...req.headers };
    delete headers["accept-encoding"];
    delete headers["if-none-match"];
    delete headers["if-modified-since"];
    const upstream = http.request(
      {
        host: backend.hostname,
        port: backend.port,
        method: req.method,
        path: req.url.slice(base.length),
        headers,
      },
      (answer) => {
        const type = String(answer.headers["content-type"] ?? "");
        const rewrite =
          base && (type.includes("text/html") || req.url.endsWith("/sw.js"));
        if (!rewrite) {
          res.writeHead(answer.statusCode, answer.headers);
          answer.pipe(res);
          return;
        }
        const chunks = [];
        answer.on("data", (c) => chunks.push(c));
        answer.on("end", () => {
          const body = Buffer.concat(chunks)
            .toString()
            .replace(
              'name="termix-base-path" content=""',
              `name="termix-base-path" content="${base}"`,
            )
            .replace('const BASE_PATH = "";', `const BASE_PATH = "${base}";`);
          const out = { ...answer.headers };
          delete out["content-length"];
          delete out.etag;
          delete out["transfer-encoding"];
          res.writeHead(answer.statusCode, out);
          res.end(body);
        });
      },
    );
    upstream.on("error", () => {
      res.writeHead(502).end("bad gateway");
    });
    req.pipe(upstream);
  });
  app.on("upgrade", (_req, socket) => socket.destroy());
  app.on("connection", (s) => {
    sockets.add(s);
    s.once("close", () => sockets.delete(s));
  });
  let port = 0;
  return {
    async listen() {
      await new Promise((r) => app.listen(port, "127.0.0.1", r));
      port = app.address().port;
      return `http://localhost:${port}${base}/`;
    },
    async close() {
      for (const s of sockets) s.destroy();
      await new Promise((r) => app.close(r));
    },
  };
}

const front = proxy("");
const url = await front.listen();
const under = proxy("/termix");
const baseUrl = await under.listen();

const creds = { username: "swtest", password: "sw-test-Passw0rd!" };
await fetch(`${url}users/create`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(creds),
});

const browser = await chromium.launch({ channel: "chromium" });
const violations = [];

async function open(at, options = {}) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    ...options,
  });
  const page = await context.newPage();
  page.on("console", (m) => {
    if (/Content Security Policy/i.test(m.text())) violations.push(m.text());
  });
  await page.goto(at);
  await page.getByLabel("Username").fill(creds.username);
  await page.getByLabel("Password", { exact: true }).fill(creds.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await finishSetup(page);
  return { context, page };
}

async function finishSetup(page) {
  const stage = page.locator('[data-slot="tab-stage"]');
  const end = Date.now() + 90_000;
  let quiet = Date.now();
  while (Date.now() < end) {
    let pressed = false;
    for (const name of [/^(Skip setup|Not now|Done)$/, /^Next$/]) {
      const button = page.getByRole("button", { name }).first();
      if (await button.isVisible().catch(() => false)) {
        await button.click().catch(() => {});
        pressed = true;
        quiet = Date.now();
        break;
      }
    }
    if (!pressed && Date.now() - quiet > 4000 && (await stage.count())) return;
    await sleep(300);
  }
  await shot(page, "stuck");
  throw new Error("The app never settled");
}

const controlled = (page) =>
  page.waitForFunction(() => !!navigator.serviceWorker.controller, null, {
    timeout: 30_000,
  });
const heading = (page) =>
  page
    .locator("h1#title")
    .textContent({ timeout: 20_000 })
    .catch(() => null);
const appBack = (page) =>
  page
    .locator('[data-slot="tab-stage"]')
    .waitFor({ state: "attached", timeout: 60_000 })
    .then(() => true)
    .catch(() => false);

try {
  // The worker installs on the production build.
  const { context, page } = await open(url);
  await controlled(page);
  check("service worker controls the app", true);

  const words = await poll(
    page,
    async () =>
      !!(await (await caches.open("termix-words")).match("/__termix/words")),
    // The app sends them a little after it has started.
    60_000,
  );
  check("the app hands the worker its words", !!words);
  const kept = await page.evaluate(async () => {
    const names = await caches.keys();
    const urls = [];
    for (const name of names) {
      for (const r of await (await caches.open(name)).keys()) {
        urls.push(new URL(r.url).pathname);
      }
    }
    return urls;
  });
  check(
    "caches hold only icons and words",
    kept.every((u) => u === "/__termix/words" || /\.(png|ico)$/.test(u)),
    kept.join(" "),
  );

  // Server stopped: nothing is listening.
  await front.close();
  await server.stop();
  await page.reload().catch(() => {});
  check(
    "server stopped shows the Termix page",
    (await heading(page)) === "Can't reach the server",
  );
  const icon = await page.evaluate(
    () => document.querySelector("img").naturalWidth,
  );
  check("its icon comes from the cache", icon > 0);
  await shot(page, "down-desktop");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, "down-phone");
  await page.setViewportSize({ width: 1440, height: 900 });

  server = await start();
  backend = new URL(server.base);
  await front.listen();
  check("comes back by itself after a restart", await appBack(page));

  // A proxy that answers for a server that is gone.
  gatewayDown = true;
  await page.reload();
  check(
    "a gateway 502 shows the Termix page",
    (await heading(page)) === "Can't reach the server",
  );
  gatewayDown = false;
  await page.getByRole("button", { name: "Retry" }).click();
  check("Retry brings the app back", await appBack(page));

  // The device itself is offline.
  await context.setOffline(true);
  await page.reload().catch(() => {});
  check("offline says so", (await heading(page)) === "You're offline");
  await context.setOffline(false);
  check("comes back when online", await appBack(page));

  // A new build is what loads, never a kept copy.
  const index = path.join(core, "dist/index.html");
  const sw = path.join(core, "dist/sw.js");
  const oldIndex = fs.readFileSync(index, "utf8");
  const oldSw = fs.readFileSync(sw, "utf8");
  try {
    fs.writeFileSync(
      index,
      oldIndex.replace("<head>", '<head><meta name="build" content="two">'),
    );
    fs.writeFileSync(
      sw,
      oldSw.replace(/"termix-static-" \+ "[^"]*"/, '"termix-static-" + "two"'),
    );
    await page.reload();
    await appBack(page);
    check(
      "a new build loads at once",
      (await page.locator('meta[name="build"]').count()) === 1,
    );
    const names = await poll(page, async () => {
      const all = await caches.keys();
      const statics = all.filter((n) => n.startsWith("termix-static-"));
      return statics.join() === "termix-static-two" && all.join(" ");
    });
    check("the new worker takes over and drops old caches", !!names, names);
  } finally {
    fs.writeFileSync(index, oldIndex);
    fs.writeFileSync(sw, oldSw);
  }
  await page.reload();
  await appBack(page);
  await controlled(page);

  // A push handed to the worker by the browser.
  await context.grantPermissions(["notifications"]);
  const cdp = await context.newCDPSession(page);
  const versions = [];
  cdp.on("ServiceWorker.workerRegistrationUpdated", (e) =>
    versions.push(...e.registrations),
  );
  await cdp.send("ServiceWorker.enable");
  await sleep(1000);
  const registration = versions.find((r) => !r.isDeleted);
  const origin = new URL(url).origin;
  await cdp.send("ServiceWorker.deliverPushMessage", {
    origin,
    registrationId: registration.registrationId,
    data: JSON.stringify({ id: 7, title: "Disk full", body: "90% used" }),
  });
  const shown = await poll(
    page,
    async () => {
      const all = await (
        await navigator.serviceWorker.ready
      ).getNotifications();
      return all.length
        ? all.map((n) => `${n.title}: ${n.body}`).join()
        : false;
    },
    10_000,
  );
  check(
    "a push becomes a notification",
    shown === "Disk full: 90% used",
    shown,
  );

  // Shortcut links open what they name.
  for (const [open, label] of [
    ["hosts", "Hosts"],
    ["quick-connect", "Quick Connect"],
    ["last-host", "Hosts"],
  ]) {
    await page.goto(`${url}?open=${open}`);
    await appBack(page);
    await sleep(2500);
    const marker =
      open === "quick-connect"
        ? page.getByText("IP or hostname")
        : page.getByRole("button", { name: "Import and export" });
    const seen = await marker
      .first()
      .isVisible()
      .catch(() => false);
    check(
      `?open=${open} opens ${label}`,
      seen && !page.url().includes("open="),
      page.url(),
    );
    await shot(page, `open-${open}`);
  }
  await context.close();

  // Dark, the other theme.
  const dark = await open(url, { colorScheme: "dark" });
  await controlled(dark.page);
  await sleep(1500);
  await front.close();
  await dark.page.reload().catch(() => {});
  await heading(dark.page);
  await shot(dark.page, "down-dark");
  await dark.page.setViewportSize({ width: 390, height: 844 });
  await shot(dark.page, "down-dark-phone");
  await front.listen();
  await dark.context.close();

  // The same under a base path.
  const sub = await open(baseUrl);
  await controlled(sub.page);
  const session = await sub.context.newCDPSession(sub.page);
  const manifest = await session.send("Page.getAppManifest");
  const parsed = JSON.parse(manifest.data);
  const targets = (parsed.shortcuts ?? []).map(
    (s) =>
      new URL(s.url, manifest.url).pathname +
      new URL(s.url, manifest.url).search,
  );
  check(
    "three shortcuts under a base path",
    targets.join() ===
      "/termix/?open=hosts,/termix/?open=quick-connect,/termix/?open=last-host" &&
      manifest.errors.length === 0,
    `${targets.join(" ")} ${JSON.stringify(manifest.errors)}`,
  );
  for (const s of parsed.shortcuts ?? []) {
    const icon = await sub.context.request.get(
      new URL(s.icons[0].src, manifest.url).href,
    );
    if (!icon.ok()) check(`icon of ${s.name}`, false);
  }
  await under.close();
  await sub.page.reload().catch(() => {});
  check(
    "the Termix page works under a base path",
    (await heading(sub.page)) === "Can't reach the server",
  );
  await under.listen();
  check("and comes back there", await appBack(sub.page));
  await sub.context.close();

  check("no CSP violations", violations.length === 0, violations.join(" | "));
} catch (error) {
  check("run", false, error.stack);
} finally {
  await browser.close();
  await front.close().catch(() => {});
  await under.close().catch(() => {});
  await server.stop();
  fs.rmSync(work, { recursive: true, force: true });
}

console.log(
  `${results.filter(Boolean).length}/${results.length} checks passed`,
);
process.exit(results.every(Boolean) ? 0 : 1);
