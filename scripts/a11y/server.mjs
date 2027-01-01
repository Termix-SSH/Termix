// A throwaway Termix for the accessibility checks: the built backend, a
// development build of the UI (the gallery is only in it), an SSH host in
// Docker and some data.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build, preview } from "vite";
import {
  createWorkspace,
  freePort,
  startServer as startBackend,
} from "../authz/lib/server.mjs";

export const USER = "walker";
export const PASS = "walker-Passw0rd!";
const root = fileURLToPath(new URL("../..", import.meta.url));
const IMAGE = "termix-a11y-target";

function docker(...args) {
  const result = spawnSync("docker", args, { encoding: "utf8" });
  if (result.status !== 0)
    throw new Error(`docker ${args[0]}: ${result.stderr}`);
  return result.stdout.trim();
}

async function startTarget() {
  docker(
    "build",
    "-q",
    "-t",
    IMAGE,
    "-f",
    path.join(root, "scripts/a11y/target.Dockerfile"),
    path.join(root, "scripts/a11y"),
  );
  const id = docker("run", "-d", "--rm", IMAGE);
  const ip = docker(
    "inspect",
    "-f",
    "{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}",
    id,
  );
  return { ip, stop: () => docker("rm", "-f", id) };
}

/** Much faster to load than the dev server, and it takes seconds to make. */
export async function buildUi(outDir) {
  process.env.NODE_ENV = "development";
  const config = {
    root,
    mode: "development",
    configFile: path.join(root, "vite.config.ts"),
    logLevel: "error",
    build: { outDir, emptyOutDir: true, minify: false },
  };
  await build(config);
  return config;
}

/** Starts everything. `fresh` leaves out the account, for the first run. */
export async function startApp({ fresh = false, target = true } = {}) {
  const space = createWorkspace();
  const plugins = path.join(space.workDir, "plugins");
  fs.mkdirSync(plugins);
  const stops = [space.cleanup];
  const stop = async () => {
    for (const fn of stops.reverse()) await fn();
  };
  try {
    const backend = await startBackend({
      coreDir: root,
      pluginsDir: plugins,
      workDir: space.workDir,
      log: () => {},
      env: { ENABLE_TELEMETRY: "false" },
    });
    stops.push(backend.stop);
    const port = await freePort();
    const vite = await preview({
      ...(await buildUi(path.join(space.workDir, "ui"))),
      // The preview takes its proxy from here.
      server: { proxy: { "/__termix_api/30001": { target: backend.base } } },
      preview: { port, strictPort: true },
    });
    stops.push(() => vite.close());
    const app = {
      url: `http://localhost:${port}`,
      api: backend.base,
      logFile: backend.logFile,
      stop,
    };
    if (fresh) return app;
    let ip = "127.0.0.1";
    if (target) {
      const host = await startTarget();
      stops.push(host.stop);
      ip = host.ip;
    }
    return { ...app, ...(await seed(backend.base, ip)) };
  } catch (error) {
    await stop();
    throw error;
  }
}

/** The host keys of the SSH host, once it answers. */
async function scanKeys(ip) {
  for (let tries = 0; tries < 20; tries++) {
    const { stdout } = spawnSync("ssh-keyscan", ["-T", "2", ip], {
      encoding: "utf8",
    });
    if (stdout?.includes(" ssh-ed25519 ")) return stdout;
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error("the SSH host did not answer");
}

async function seed(base, ip) {
  let auth = {};
  const call = async (method, route, body) => {
    const response = await fetch(`${base}${route}`, {
      method,
      headers: { "content-type": "application/json", origin: base, ...auth },
      body: body && JSON.stringify(body),
    });
    if (!response.ok)
      throw new Error(
        `${method} ${route}: ${response.status} ${await response.text()}`,
      );
    return { response, data: await response.json().catch(() => null) };
  };
  const account = { username: USER, password: PASS };
  await call("POST", "/users/create", account);
  const login = await call("POST", "/users/login", account);
  auth = {
    cookie: login.response.headers
      .getSetCookie()
      .map((line) => line.split(";")[0])
      .join("; "),
  };
  const me = (await call("GET", "/users/me")).data;
  const key = (
    await call("POST", "/users/api-keys", {
      name: "walk",
      scopes: ["full"],
      userId: me.userId ?? me.id,
    })
  ).data.token;
  const host = (extra) =>
    call("POST", "/host/db/host", {
      ip,
      port: 22,
      username: "walk",
      authType: "password",
      password: "fixture-pass",
      enableTerminal: true,
      enableFileManager: true,
      enableTunnel: true,
      enableDocker: true,
      ...extra,
    });
  const first = await host({
    name: "Testing",
    folder: "Lab",
    tags: ["web"],
    pin: true,
  });
  const second = await host({ name: "Second", folder: "Lab", port: 2222 });
  await call("PATCH", "/host/bulk-update", {
    hostIds: [first.data.id, second.data.id],
    updates: { pluginEnable: { docker: true, tunnels: true } },
  });
  // "Second" stays unknown, so connecting to it asks about its key.
  if (ip !== "127.0.0.1")
    await call("POST", "/host/known-hosts/import/apply", {
      content: await scanKeys(ip),
      replace: [],
    });
  await host({ name: "Offline", ip: "127.0.0.1", port: 9, folder: "Away" });
  // A saved login with no password asks for one when connecting.
  const asks = await call("POST", "/credentials", {
    name: "Asks for the password",
    authType: "password",
    username: "walk",
  });
  await host({
    name: "No password",
    folder: "Away",
    authType: "credential",
    credentialId: asks.data.id,
    password: undefined,
  });
  const careful = await host({
    name: "Careful",
    folder: "Away",
    careful: true,
  });
  await call("PUT", `/plugins/ssh-terminal/settings/host/${careful.data.id}`, {
    showTimes: true,
  });
  await call("PUT", `/plugins/web-endpoint/settings/host/${first.data.id}`, {
    enableWebUi: true,
    webUiConfig: {
      endpoints: [
        {
          id: "router",
          label: "Router",
          scheme: "https",
          port: 443,
          path: "/",
          access: "termix",
          render: "embedded",
        },
      ],
    },
  });
  const desktop = await host({
    name: "S27 RDP fixture",
    ip: "127.0.0.1",
    connectionType: "rdp",
    port: 3389,
  });
  const settings = (id, values) =>
    call("PUT", `/plugins/${id}/settings/host/${desktop.data.id}`, values);
  await settings("remote-desktop", { enableRdp: true });
  await settings("ssh-terminal", { enableTerminal: false });
  // Someone to share with and something to run, for the keyboard walk.
  await call("POST", "/users/create", {
    username: "guest",
    password: "guest-Passw0rd!",
  });
  await call("POST", "/plugin-api/snippets", {
    name: "Say hello",
    content: "echo keyboard-ran",
  });
  await call("POST", "/credentials", {
    name: "Lab login",
    authType: "password",
    username: "walk",
    password: "fixture-pass",
  });
  return { key, ip };
}
