#!/usr/bin/env node
/**
 * The restore test: the built image makes some data and a backup, the server
 * is wiped, an empty one takes the backup, and everything must be back.
 *
 *   node scripts/restore-check.mjs <image>
 *
 * RESTORE_CHECK_WRAPPER runs the four container steps through a command of its
 * own (the Lab user has no Docker), as "<command> up <image> | down | state |
 * logs" with the server on RESTORE_CHECK_PORT.
 */

import { spawnSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";

const image = process.argv[2];
if (!image) {
  console.error("Usage: node scripts/restore-check.mjs <image>");
  process.exit(2);
}

const NAME = "termix-restore-check";
const PORT = Number(process.env.RESTORE_CHECK_PORT || 18081);
const BASE = `http://127.0.0.1:${PORT}`;
const USER = { username: "restore", password: "Restore-check-5821" };
const PASSPHRASE = "restore check passphrase";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const wrapper = process.env.RESTORE_CHECK_WRAPPER?.split(" ");

function run(command, args) {
  const done = spawnSync(command, args, { encoding: "utf8" });
  if (done.status !== 0) {
    throw new Error(`${args[0]} failed: ${done.stderr.trim()}`);
  }
  return done.stdout.trim();
}

const docker = (...args) => run("docker", args);
const wrapped = (...args) => run(wrapper[0], [...wrapper.slice(1), ...args]);

function wipe() {
  if (wrapper) {
    wrapped("down");
    return;
  }
  spawnSync("docker", ["rm", "-f", NAME]);
  spawnSync("docker", ["volume", "rm", "-f", NAME]);
}

function start() {
  if (wrapper) {
    wrapped("up", image);
    return;
  }
  // The restart policy matters: a restore ends with the server leaving.
  docker(
    "run",
    "-d",
    "--name",
    NAME,
    "--restart",
    "unless-stopped",
    "-p",
    `127.0.0.1:${PORT}:8080`,
    "-v",
    `${NAME}:/app/data`,
    "-e",
    "ENABLE_TELEMETRY=false",
    image,
  );
}

/** The container's health and how often it was started again. */
function containerState() {
  const [health, restarts] = (
    wrapper
      ? wrapped("state")
      : docker(
          "inspect",
          "-f",
          "{{.State.Health.Status}} {{.RestartCount}}",
          NAME,
        )
  ).split(" ");
  return { health, restarts: Number(restarts) };
}

function showLogs() {
  const [command, ...args] = wrapper
    ? [...wrapper, "logs"]
    : ["docker", "logs", "--tail", "200", NAME];
  spawnSync(command, args, { stdio: "inherit" });
}

let cookie = "";

async function request(method, route, { body, raw, ok = true } = {}) {
  const response = await fetch(`${BASE}${route}`, {
    method,
    headers: {
      "content-type": raw ? "application/octet-stream" : "application/json",
      origin: BASE,
      ...(cookie ? { cookie } : {}),
    },
    body: raw ?? (body ? JSON.stringify(body) : undefined),
    signal: AbortSignal.timeout(120_000),
  });
  const bytes = Buffer.from(await response.arrayBuffer());
  if (ok && !response.ok) {
    throw new Error(
      `${method} ${route} answered ${response.status}: ${bytes.subarray(0, 300)}`,
    );
  }
  const json = response.headers.get("content-type")?.includes("json");
  return { response, bytes, data: json ? JSON.parse(bytes) : null };
}

/** Waits for `check` to return something, and stops on a crash loop. */
async function until(what, check, seconds = 300) {
  const end = Date.now() + seconds * 1000;
  let last;
  while (Date.now() < end) {
    try {
      const result = await check();
      if (result) return result;
    } catch (error) {
      last = error;
      if (error.message.startsWith("the restore failed")) throw error;
    }
    if (containerState().restarts > 3) {
      throw new Error("the server keeps restarting");
    }
    await sleep(3000);
  }
  throw new Error(
    `gave up waiting for ${what}: ${last?.message ?? "no answer"}`,
  );
}

const ready = () =>
  until("the server", async () => containerState().health === "healthy");

async function login() {
  cookie = "";
  const { response } = await request("POST", "/users/login", { body: USER });
  cookie = response.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");
}

async function seed() {
  await request("POST", "/users/create", { body: USER });
  await login();
  const { data: saved } = await request("POST", "/credentials", {
    body: {
      name: "kept-login",
      authType: "password",
      username: "deploy",
      password: "kept-login-pass",
    },
  });
  await request("POST", "/host/db/host", {
    body: {
      name: "kept-host",
      ip: "192.0.2.10",
      port: 22,
      username: "bench",
      authType: "password",
      password: "kept-host-pass",
      enableTerminal: true,
    },
  });
  await request("POST", "/plugin-api/snippets", {
    body: { name: "kept-snippet", content: "uptime" },
  });
  await request("PATCH", "/users/notification-private-endpoints", {
    body: { hosts: ["kept.example"] },
  });
  return saved.id;
}

/** What has to be the same on the restored server. */
async function snapshot(loginId) {
  const get = async (route) => (await request("GET", route)).data;
  const exported = await get("/plugin-api/import-export/export");
  const saved = await get(`/credentials/${loginId}`);
  const snippets = await get("/plugin-api/snippets");
  const hosts = await get("/users/notification-private-endpoints");
  const { schedule } = await get("/server-backup");
  // editVersion is hashed with the login key, which a restored server keeps
  // its own of, so it is left out.
  const text = JSON.stringify(
    { exported, saved, snippets, hosts, schedule },
    (key, value) => (key === "editVersion" ? undefined : value),
  );
  const state = JSON.parse(text);
  for (const value of [
    "kept-host-pass",
    "kept-login-pass",
    "kept-snippet",
    "kept.example",
  ]) {
    if (!text.includes(value)) throw new Error(`${value} is not on the server`);
  }
  return state;
}

/** Backs up with the saved passphrase and returns the checked result. */
async function backUp() {
  const { data } = await request("POST", "/server-backup/run", {
    body: { currentPassword: USER.password },
  });
  const run = await until("the backup", async () => {
    const state = (await request("GET", "/server-backup")).data;
    return state.history.find((entry) => entry.name === data.name);
  });
  if (!run.ok) throw new Error(`the backup failed: ${run.problem}`);
  return data.name;
}

async function download(name) {
  const route = `/server-backup/${encodeURIComponent(name)}/download`;
  const { data } = await request("POST", route);
  const { bytes } = await request(
    "GET",
    `/server-backup/download?ticket=${encodeURIComponent(data.ticket)}`,
  );
  return bytes;
}

async function restore(file) {
  const { data: upload } = await request(
    "POST",
    "/server-backup/restore/upload",
    { body: { size: file.length } },
  );
  for (let offset = 0; offset < file.length; offset += upload.partBytes) {
    await request(
      "PUT",
      `/server-backup/restore/upload/${upload.id}?offset=${offset}`,
      { raw: file.subarray(offset, offset + upload.partBytes) },
    );
  }
  await request("POST", "/server-backup/restore", {
    body: { id: upload.id, passphrase: PASSPHRASE },
  });
  // The server restarts with the backup, and then it has accounts again.
  await until("the restored server", async () => {
    const { data } = await request("GET", "/server-backup/restore", {
      ok: false,
    });
    if (data?.step === "failed") {
      throw new Error(`the restore failed: ${data.code}`);
    }
    return data?.available === false;
  });
  await ready();
}

async function main() {
  wipe();
  console.log("starting the server");
  start();
  await ready();
  const loginId = await seed();
  await request("PUT", "/server-backup/schedule", {
    body: {
      schedule: "daily",
      hour: 3,
      zone: "America/Chicago",
      keep: 3,
      passphrase: PASSPHRASE,
      currentPassword: USER.password,
    },
  });
  const before = await snapshot(loginId);
  console.log("backing up");
  const name = await backUp();
  const file = await download(name);
  console.log(`got ${name}, ${file.length} bytes`);

  console.log("wiping the server");
  wipe();
  cookie = "";
  start();
  await ready();

  console.log("restoring");
  await restore(file);
  await login();
  const after = await snapshot(loginId);
  for (const key of Object.keys(before)) {
    if (!isDeepStrictEqual(before[key], after[key])) {
      // Test data only, so it is safe to show.
      console.error("before:", JSON.stringify(before[key]));
      console.error("after:", JSON.stringify(after[key]));
      throw new Error(`${key} is not the same after the restore`);
    }
  }
  // Proves the sealed passphrase still opens with the restored keys.
  console.log("backing up the restored server");
  await backUp();
  console.log("restore check passed");
}

try {
  await main();
} catch (error) {
  console.error(`restore check failed: ${error.message}`);
  showLogs();
  process.exitCode = 1;
} finally {
  wipe();
}
