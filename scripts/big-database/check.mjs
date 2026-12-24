/**
 * Upgrades a big 26.12.2 database with a built image and fails when rows are
 * lost, it takes too long or it needs too much memory. The limits are in
 * scripts/budgets/budgets.json under bigDatabase.
 *
 *   tsx scripts/big-database/check.mjs --image termix-budget
 *     [--only sqlite,mysql] [--keep] [--out result.json]
 *
 * Needs Docker on Linux. The network has no way out, so nothing is downloaded
 * or reached. --keep leaves the SQLite server running for budgets/feel.mjs and
 * prints its address.
 *
 * Time is from starting the container until the log says the backend started.
 * Memory is the highest sum of what the container's processes hold themselves,
 * read ten times a second. Files the kernel caches don't count.
 */

import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import keys from "../../src/backend/tests/fixtures/upgrade/keys.json" with { type: "json" };
import { limitFailures, limitTable, parseArgs } from "../budgets/lib.mjs";
import { fill, fillOnline, PASSWORD, SIZES } from "./fill.mjs";
import { compareCounts } from "./compare.mjs";
import { openStore } from "./store.mjs";

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const FIXTURES = path.join(ROOT, "src/backend/tests/fixtures/upgrade");
const NETWORK = "termix-big";
const APP = "termix-big";
const READY = "Termix backend started successfully";

const args = parseArgs(process.argv.slice(2));
const image = String(args.image ?? "termix-budget");
const wanted = String(args.only ?? "postgres,mysql,sqlite").split(",");

const docker = (list, options = {}) =>
  execFileSync("docker", list, {
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
    ...options,
  }).trim();
const remove = (name) => {
  try {
    docker(["rm", "-f", name]);
  } catch {
    // It was not there.
  }
};
const addressOf = (name) =>
  docker([
    "inspect",
    "-f",
    "{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}",
    name,
  ]);

const SERVERS = {
  postgres: {
    run: [
      "-e",
      "POSTGRES_USER=termix",
      "-e",
      "POSTGRES_PASSWORD=termix",
      "-e",
      "POSTGRES_DB=termix",
      "postgres:17",
    ],
    client: [
      "-e",
      "PGPASSWORD=termix",
      "termix-big-postgres",
      ..."psql -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U termix -d termix".split(
        " ",
      ),
    ],
    url: (host) => `postgres://termix:termix@${host}:5432/termix`,
  },
  mysql: {
    run: [
      "-e",
      "MYSQL_ROOT_PASSWORD=termix",
      "-e",
      "MYSQL_DATABASE=termix",
      "mysql:8.4",
    ],
    client: [
      "-e",
      "MYSQL_PWD=termix",
      "termix-big-mysql",
      ..."mysql -h127.0.0.1 -uroot termix".split(" "),
    ],
    url: (host) => `mysql://root:termix@${host}:3306/termix`,
  },
};

/** A database server with the 26.12.2 dump in it. Returns its address. */
async function startServer(dialect) {
  const server = SERVERS[dialect];
  const name = `termix-big-${dialect}`;
  remove(name);
  docker(["run", "-d", "--name", name, "--network", NETWORK, ...server.run]);
  // Over TCP, since both images first run a server for setup without it.
  for (let i = 0; ; i++) {
    try {
      docker(["exec", "-i", ...server.client], { input: "SELECT 1;" });
      break;
    } catch (error) {
      if (i > 90) throw error;
      await sleep(1000);
    }
  }
  const dump = gunzipSync(
    fs.readFileSync(path.join(FIXTURES, `26.12.2.${dialect}.sql.gz`)),
  );
  docker(["exec", "-i", ...server.client], { input: dump });
  return server.url(addressOf(name));
}

/** The memory a container's processes hold themselves, sampled until stopped. */
function watchMemory(name) {
  const pid = docker(["inspect", "-f", "{{.State.Pid}}", name]);
  const group = /^0::(.+)$/m.exec(
    fs.readFileSync(`/proc/${pid}/cgroup`, "utf8"),
  )[1];
  const file = path.join("/sys/fs/cgroup", group, "memory.stat");
  let peak = 0;
  const timer = setInterval(() => {
    try {
      const anon = /^anon (\d+)$/m.exec(fs.readFileSync(file, "utf8"));
      peak = Math.max(peak, Number(anon?.[1] ?? 0));
    } catch {
      // The container stopped.
    }
  }, 100);
  return () => {
    clearInterval(timer);
    return Math.ceil(peak / 1048576);
  };
}

/** Starts the app container and waits for the log line that says it is up. */
async function start() {
  const since = Date.now();
  docker(["start", APP]);
  const stopWatch = watchMemory(APP);
  const log = spawn("docker", [
    "logs",
    "-f",
    "--since",
    new Date(since).toISOString(),
    APP,
  ]);
  let text = "";
  const took = await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("Not started after 10 minutes")),
      600_000,
    );
    const read = (data) => {
      text += data;
      if (text.includes(READY)) {
        clearTimeout(timer);
        resolve(Date.now() - since);
      }
    };
    log.stdout.on("data", read);
    log.stderr.on("data", read);
    log.on("exit", () => {
      clearTimeout(timer);
      reject(new Error("The container stopped before it was up"));
    });
  }).catch((error) => {
    console.error(text.slice(-6000));
    throw error;
  });
  log.removeAllListeners("exit");
  log.kill();
  return { ms: took, peakMb: stopWatch(), log: text };
}

async function signIn(base) {
  const response = await fetch(`${base}/users/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: base },
    body: JSON.stringify({ username: "test", password: PASSWORD }),
  });
  const cookie = response.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");
  if (!response.ok || !cookie) {
    throw new Error(`Could not sign in: ${response.status}`);
  }
  return cookie;
}

async function check(dialect, work) {
  const problems = [];
  const env = {
    ENCRYPTION_KEY:
      keys[dialect === "sqlite" ? "26.12.2" : `26.12.2-${dialect}`],
    DATABASE_KEY: crypto.randomBytes(32).toString("hex"),
    JWT_SECRET: crypto.randomBytes(32).toString("hex"),
    AUDIT_LOG_MAX_ENTRIES: "1000000",
    ENABLE_TELEMETRY: "false",
    PUID: String(process.getuid()),
    PGID: String(process.getgid()),
  };
  const data = path.join(work, dialect);
  fs.mkdirSync(data);

  let target;
  let began = Date.now();
  if (dialect === "sqlite") {
    target = path.join(work, "plain.sqlite");
    fs.writeFileSync(
      target,
      gunzipSync(fs.readFileSync(path.join(FIXTURES, "26.12.2.sqlite.gz"))),
    );
  } else {
    target = await startServer(dialect);
    env.DATABASE_DIALECT = dialect;
    env.DATABASE_URL = target;
  }
  await fill(dialect, target);
  const store = await openStore(dialect, target);
  const before = await store.counts();
  await store.close();
  console.log(`${dialect}: filled in ${Date.now() - began} ms`);

  if (dialect === "sqlite") {
    // 26.12.2 kept the whole database as one encrypted file.
    process.env.DATABASE_KEY = env.DATABASE_KEY;
    const { DatabaseFileEncryption } =
      await import("../../src/backend/database/database-file-encryption.ts");
    await DatabaseFileEncryption.encryptDatabaseFromBuffer(
      fs.readFileSync(target),
      path.join(data, "db.sqlite.encrypted"),
    );
    fs.rmSync(target);
  }

  const envFile = path.join(work, `${dialect}.env`);
  fs.writeFileSync(
    envFile,
    Object.entries(env)
      .map(([key, value]) => `${key}=${value}\n`)
      .join(""),
    { mode: 0o600 },
  );
  remove(APP);
  docker([
    "create",
    ...["--name", APP, "--network", NETWORK, "--env-file", envFile],
    ...["-v", `${data}:/app/data`],
    image,
  ]);

  const first = await start();
  const base = `http://${addressOf(APP)}:8080`;
  const cookie = await signIn(base);
  const response = await fetch(`${base}/host/db/host`, {
    headers: { cookie, origin: base },
  });
  const hosts = await response.json();
  if (!Array.isArray(hosts) || hosts.length < SIZES.hosts) {
    problems.push(`the host list has ${hosts?.length} hosts`);
  }

  // Let the start's background work finish, then compare with the copy.
  await sleep(5000);
  docker(["stop", "-t", "30", APP]);
  let from = target;
  if (dialect === "sqlite") {
    const { default: Database } = await import("better-sqlite3");
    from = new Database(path.join(data, "db.sqlite.pages"));
    from.key(Buffer.from(env.DATABASE_KEY, "hex"));
  }
  const upgraded = await openStore(dialect, from);
  problems.push(...compareCounts(before, await upgraded.counts()));
  await fillOnline(upgraded);
  await upgraded.close();

  const second = await start();
  const result = {
    upgradeMs: first.ms,
    upgradePeakMb: first.peakMb,
    secondStartMs: second.ms,
    secondStartPeakMb: second.peakMb,
  };
  if (args.log)
    fs.writeFileSync(`${args.log}-${dialect}.log`, first.log + second.log);
  return { result, problems, base };
}

const { bigDatabase: limits } = JSON.parse(
  fs.readFileSync(path.join(ROOT, "scripts/budgets/budgets.json"), "utf8"),
);
const work = fs.mkdtempSync(path.join(os.tmpdir(), "termix-big-"));
const results = {};
let failed = false;
try {
  try {
    docker(["network", "create", "--internal", NETWORK]);
  } catch {
    // Left from a run before.
  }
  for (const dialect of wanted) {
    const { result, problems, base } = await check(dialect, work);
    problems.push(...limitFailures(result, limits));
    results[dialect] = { ...result, problems };
    failed ||= problems.length > 0;
    const table = limitTable(
      `Big database upgrade | ${dialect}`,
      result,
      limits,
    );
    console.log(table);
    if (problems.length) console.error(problems.join("\n"));
    if (process.env.GITHUB_STEP_SUMMARY)
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${table}\n`);
    remove(`termix-big-${dialect}`);
    if (args.keep && dialect === wanted.at(-1)) console.log(`url=${base}`);
  }
} finally {
  if (args.out) {
    fs.writeFileSync(String(args.out), `${JSON.stringify(results, null, 2)}\n`);
  }
  if (!args.keep) {
    remove(APP);
    for (const dialect of wanted) remove(`termix-big-${dialect}`);
    try {
      docker(["network", "rm", NETWORK]);
    } catch {
      // Something else still uses it.
    }
    fs.rmSync(work, { recursive: true, force: true });
  }
}
process.exit(failed ? 1 : 0);
