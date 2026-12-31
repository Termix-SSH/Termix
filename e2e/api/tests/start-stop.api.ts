// How the server starts, stops and what it leaves in its log.
import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { freePort } from "../../../scripts/authz/lib/server.mjs";
import { Client, sessionToken } from "./helpers/client.ts";
import { target } from "./helpers/env.ts";
import { makeHost, openTerminal } from "./helpers/hosts.ts";

const STARTER = path.resolve(
  import.meta.dirname,
  "../../../dist/backend/backend/starter.js",
);
/** Docker sends SIGKILL after this long. */
const DOCKER_WAIT_MS = 10_000;

let folder: string;
const children = new Set<ChildProcess>();

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "termix-start-"));
  fs.mkdirSync(path.join(folder, "plugins"));
});

afterEach(() => {
  for (const child of children) child.kill("SIGKILL");
  children.clear();
  fs.chmodSync(folder, 0o700);
  fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10 });
});

interface Running {
  child: ChildProcess;
  port: number;
  log: () => string;
  exit: Promise<number | null>;
}

async function start(env: Record<string, string> = {}): Promise<Running> {
  const port = await freePort();
  const child = spawn(process.execPath, [STARTER], {
    cwd: folder,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      NODE_ENV: "production",
      DATA_DIR: path.join(folder, "data"),
      EMBEDDED_BACKEND_PORT: String(port),
      TERMIX_BUNDLED_PLUGINS_DIR: path.join(folder, "plugins"),
      ENABLE_TELEMETRY: "false",
      LOG_LEVEL: "debug",
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.add(child);
  let text = "";
  child.stdout?.on("data", (chunk) => (text += chunk));
  child.stderr?.on("data", (chunk) => (text += chunk));
  const exit = new Promise<number | null>((resolve) =>
    child.once("close", (code) => resolve(code)),
  );
  return { child, port, log: () => text, exit };
}

async function ready(server: Running): Promise<string> {
  const started = await Promise.race([
    server.exit.then(() => false),
    expect
      .poll(server.log, { timeout: 60_000 })
      .toContain("Termix backend started successfully")
      .then(() => true),
  ]);
  if (!started) throw new Error(`It stopped: ${server.log().slice(-1500)}`);
  return `http://127.0.0.1:${server.port}`;
}

async function signIn(url: string, account: object): Promise<Client> {
  const answer = await new Client(null, undefined, url).want(
    200,
    "POST",
    "/users/login",
    { body: account },
  );
  return new Client(sessionToken(answer), undefined, url);
}

/** Leaves with an error and says why, instead of hanging or a bare stack. */
async function refuses(server: Running, why: RegExp): Promise<void> {
  expect(await server.exit).toBe(1);
  expect(server.log()).toMatch(why);
}

it("stops within 10 seconds with sessions open, and keeps its secrets out of the log", async () => {
  const account = {
    username: "e2e-stop",
    password: `Stop-${crypto.randomUUID()}`,
  };
  const wrong = `Wrong-${crypto.randomUUID()}`;
  const note = `Key-${crypto.randomUUID()}`;
  const server = await start();
  const url = await ready(server);
  const nobody = new Client(null, undefined, url);
  await nobody.post("/users/create", account);
  await nobody.call("POST", "/users/login", {
    body: { ...account, password: wrong },
  });
  const me = await signIn(url, account);

  const host = await makeHost(me);
  await me.want(201, "POST", "/credentials", {
    body: {
      name: "E2E key",
      username: target.user,
      authType: "password",
      password: note,
    },
  });
  const terminal = await openTerminal(me, host, {}, url);
  await me.post("/plugin-api/file-manager/connect", {
    sessionId: "e2e-stop",
    hostId: host.id,
    ip: host.ip,
    port: host.port,
    username: host.username,
  });
  const events = await fetch(`${url}/events`, {
    headers: { authorization: `Bearer ${me.token}` },
  });
  expect(events.status).toBe(200);
  const eventsEnded = events.text().then(
    () => true,
    () => true,
  );

  const asked = Date.now();
  server.child.kill("SIGTERM");
  expect(await server.exit).toBe(0);
  expect(Date.now() - asked).toBeLessThan(DOCKER_WAIT_MS);
  expect(await eventsEnded).toBe(true);
  await expect.poll(() => terminal.closed).not.toBeNull();
  // Open sockets may use up the first step, the ones after it have to finish.
  expect(server.log()).not.toMatch(/"(plugins|database)" (ran out|skipped)/);

  const keys = fs
    .readFileSync(path.join(folder, "data/.env"), "utf8")
    .split("\n")
    .filter((line) => /^[A-Z_]*(KEY|SECRET|TOKEN)[A-Z_]*=./.test(line))
    .map((line) => line.slice(line.indexOf("=") + 1));
  expect(keys.length).toBeGreaterThan(2);
  const secrets: [string, string][] = [
    ["password", account.password],
    ["wrong", wrong],
    ["credential", note],
    ["host", target.password],
    ["session", me.token ?? ""],
    ...keys.map((key, at): [string, string] => [`key ${at}`, key]),
  ];
  const found = secrets
    .filter(([, value]) => server.log().includes(value))
    .map(([name]) => name);
  expect(found).toEqual([]);

  // What was saved is still there.
  const again = await start();
  const back = await signIn(await ready(again), account);
  expect(await back.get("/host/db/host")).toHaveLength(1);
});

it("does not wait for the event streams of open windows", async () => {
  const account = { username: "e2e-idle", password: "E2e-Passw0rd!idle" };
  const server = await start();
  const url = await ready(server);
  await new Client(null, undefined, url).post("/users/create", account);
  const me = await signIn(url, account);
  const events = await fetch(`${url}/events`, {
    headers: { authorization: `Bearer ${me.token}` },
  });
  server.child.kill("SIGTERM");
  expect(await server.exit).toBe(0);
  await events.text();
  expect(server.log()).not.toMatch(/ran out of time/);
});

it("stops while it is still starting", async () => {
  const server = await start();
  await expect.poll(server.log).toContain("initialization started");
  const asked = Date.now();
  server.child.kill("SIGTERM");
  expect(await server.exit).toBe(0);
  expect(Date.now() - asked).toBeLessThan(DOCKER_WAIT_MS);
});

it("says that its port is taken", async () => {
  const other = net.createServer().listen(0);
  await new Promise((resolve) => other.once("listening", resolve));
  const { port } = other.address() as net.AddressInfo;
  await refuses(
    await start({ EMBEDDED_BACKEND_PORT: String(port) }),
    new RegExp(`${port}.*(in use|taken)`, "i"),
  );
  other.close();
});

it("says that the data folder can't be written", async () => {
  fs.chmodSync(folder, 0o500);
  await refuses(await start(), /can't create its data folder/);
  fs.chmodSync(folder, 0o700);
  fs.mkdirSync(path.join(folder, "data"), { mode: 0o500 });
  await refuses(await start(), /data folder|writ/i);
});

it("says that the data folder is a file", async () => {
  fs.writeFileSync(path.join(folder, "data"), "");
  await refuses(await start(), /there is a file with that name/);
});

it("does not start over a broken database, and leaves it alone", async () => {
  const file = path.join(folder, "data/db.sqlite.encrypted");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, "not a database");
  await refuses(await start(), /database/i);
  expect(fs.readFileSync(file, "utf8")).toBe("not a database");
});

it("names a wrong value instead of falling back in silence", async () => {
  await refuses(
    await start({ DATABASE_DIALECT: "oracle" }),
    /DATABASE_DIALECT/,
  );
  // Its keys would be used instead of the one set here.
  fs.rmSync(path.join(folder, "data"), { recursive: true });
  const server = await start({
    ENABLE_SSL: "yes",
    LOG_LEVEL: "loud",
    JWT_SECRET: "short",
  });
  await ready(server);
  expect(server.log()).toContain("ENABLE_SSL should be true or false");
  expect(server.log()).toContain("LOG_LEVEL should be debug");
  expect(server.log()).toMatch(/JWT_SECRET is set but has fewer than/);
});
