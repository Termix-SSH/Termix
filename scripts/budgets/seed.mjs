#!/usr/bin/env node
// Create an admin and 100 hosts on an empty benchmark server.

import { parseArgs } from "./lib.mjs";

const args = parseArgs(process.argv.slice(2));
const base = String(args.url ?? "http://localhost:8080").replace(/\/+$/, "");
const user = String(args.user ?? "budget");
const pass = String(args.pass ?? "budget-pass-123");
const timeoutMs = Number(args.timeout ?? 600_000);
const target = String(args.target ?? "127.0.0.1");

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

  for (let i = 1; i <= 100; i++) {
    const name = "bench-" + String(i).padStart(3, "0");
    const host = await call("POST", "/host/db/host", {
      cookie,
      body: {
        name,
        ip: target,
        port: 22,
        username: "bench",
        authType: "password",
        password: "fixture-pass",
        enableTerminal: true,
        enableFileManager: true,
      },
    });
    if (!host.response.ok)
      throw new Error(`could not add ${name}: ${host.response.status}`);
  }
  const look = await call("PUT", "/user-preferences/look/defaults", {
    cookie,
    body: { theme: "dark" },
  });
  if (!look.response.ok) {
    throw new Error(`could not set the default look: ${look.response.status}`);
  }
  console.log(JSON.stringify({ user, hosts: 100 }));
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
