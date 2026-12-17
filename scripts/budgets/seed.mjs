#!/usr/bin/env node
// Prepares a fresh server for the budget run: makes the first user (an
// admin), enables the installed plugins and waits
// until they run. Telemetry stays off so CI never reports anything.
//
//   node scripts/budgets/seed.mjs --url http://localhost:8080
//     [--user budget] [--pass ...] [--timeout 600000]

import { parseArgs } from "./lib.mjs";

const args = parseArgs(process.argv.slice(2));
const base = String(args.url ?? "http://localhost:8080").replace(/\/+$/, "");
const user = String(args.user ?? "budget");
const pass = String(args.pass ?? "budget-pass-123");
const timeoutMs = Number(args.timeout ?? 600_000);
const KEEP_OFF = new Set(["telemetry"]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForServer() {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const response = await fetch(`${base}/health`);
      if (response.ok) return;
    } catch {
      // not up yet
    }
    await sleep(2000);
  }
  throw new Error("server did not answer /health");
}

async function call(method, path, { cookie, body } = {}) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      origin: base,
      ...(cookie ? { cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { response, data };
}

async function main() {
  await waitForServer();
  const created = await call("POST", "/users/create", {
    body: { username: user, password: pass },
  });
  if (!created.response.ok && created.response.status !== 409) {
    throw new Error(`could not create the user: ${created.response.status}`);
  }
  const login = await call("POST", "/users/login", {
    body: { username: user, password: pass },
  });
  if (!login.response.ok) {
    throw new Error(`could not log in: ${login.response.status}`);
  }
  // A browser session: the cookie, sent with this server as the origin.
  const cookie = (login.response.headers.getSetCookie?.() ?? [])
    .map((line) => line.split(";")[0])
    .join("; ");
  if (!cookie) throw new Error("no session cookie after login");

  const { data: listed } = await call("GET", "/plugins", { cookie });
  const staged = Array.isArray(listed) ? listed : (listed?.plugins ?? []);
  for (const plugin of staged) {
    if (plugin.source === "builtin" || plugin.state === "retired") continue;
    const enabled = !KEEP_OFF.has(plugin.id);
    if (plugin.enabled === enabled) continue;
    const res = await call("PATCH", `/plugins/${plugin.id}/state`, {
      cookie,
      body: { enabled },
    });
    if (!res.response.ok) {
      throw new Error(`could not switch ${plugin.id}: ${res.response.status}`);
    }
  }

  const end = Date.now() + timeoutMs;
  for (;;) {
    const { data } = await call("GET", "/plugins", { cookie });
    const list = Array.isArray(data) ? data : (data?.plugins ?? []);
    const wanted = list.filter((p) => p.enabled);
    const active = wanted.filter((p) => p.state === "active").length;
    const failed = wanted.filter((p) => p.state === "failed").map((p) => p.id);
    console.log(`${active} of ${wanted.length} plugins active`);
    if (active + failed.length >= wanted.length) {
      if (failed.length > 0) console.log(`failed: ${failed.join(", ")}`);
      break;
    }
    if (Date.now() > end) throw new Error("plugins did not all start");
    await sleep(5000);
  }
  if (staged.some((p) => p.id === "telemetry" && p.source === "builtin")) {
    const status = await call("GET", "/plugin-api/telemetry/status", {
      cookie,
    });
    if (!status.response.ok) throw new Error("could not read telemetry status");
    if (status.data.enabled) {
      const saved = await call("PUT", "/plugins/telemetry/settings/admin", {
        cookie,
        body: { enabled: false },
      });
      if (!saved.response.ok) throw new Error("could not disable telemetry");
    }
  }
  const look = await call("PUT", "/user-preferences/look/defaults", {
    cookie,
    body: { theme: "dark" },
  });
  if (!look.response.ok) {
    throw new Error(`could not set the default look: ${look.response.status}`);
  }
  console.log(JSON.stringify({ user, plugins: staged.length }));
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
