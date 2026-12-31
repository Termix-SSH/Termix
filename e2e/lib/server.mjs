// A throwaway Termix from this checkout: the built backend, started again when
// a restore asks for it, and a development build of the UI.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { preview } from "vite";
import { buildUi } from "../../scripts/a11y/server.mjs";
import { freePort } from "../../scripts/authz/lib/server.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
const starter = path.join(root, "dist/backend/backend/starter.js");
const RESTART = 75;

function startBackend(folder, port) {
  const log = fs.openSync(path.join(folder, "server.log"), "a");
  let stopping = false;
  let child;
  let exited;
  let failed = null;
  const run = () => {
    child = spawn(process.execPath, [starter], {
      cwd: folder,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        NODE_ENV: "production",
        DATA_DIR: path.join(folder, "data"),
        EMBEDDED_BACKEND_PORT: String(port),
        TERMIX_BUNDLED_PLUGINS_DIR: path.join(folder, "plugins"),
        ENABLE_TELEMETRY: "false",
      },
      stdio: ["ignore", log, log, "ipc"],
    });
    exited = new Promise((done) =>
      child.once("exit", (code) => {
        if (code === RESTART && !stopping) run();
        else if (!stopping) failed = code ?? "a signal";
        done();
      }),
    );
  };
  run();
  return {
    failed: () => failed,
    stop: async () => {
      stopping = true;
      if (child.exitCode === null && child.signalCode === null) {
        child.send({ type: "shutdown" });
        const timer = setTimeout(() => child.kill("SIGKILL"), 20_000);
        await exited;
        clearTimeout(timer);
      }
      fs.closeSync(log);
    },
  };
}

/** Starts an empty server. The answer has its address and a stop(). */
async function startServer(wanted) {
  if (!fs.existsSync(starter))
    throw new Error("Run npm run build:backend:core first.");
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "termix-e2e-"));
  fs.mkdirSync(path.join(folder, "data"));
  fs.mkdirSync(path.join(folder, "plugins"));
  const apiPort = await freePort();
  const backend = startBackend(folder, apiPort);
  let web;
  const stop = async () => {
    await web?.close();
    await backend.stop();
    fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10 });
  };
  try {
    const api = `http://127.0.0.1:${apiPort}`;
    const end = Date.now() + 120_000;
    while (!(await fetch(`${api}/users/setup-required`).catch(() => null))) {
      if (backend.failed() !== null || Date.now() > end)
        throw new Error(
          `Termix did not start: ${fs.readFileSync(path.join(folder, "server.log"), "utf8").slice(-2000)}`,
        );
      await new Promise((done) => setTimeout(done, 300));
    }
    const port = wanted ?? (await freePort());
    web = await preview({
      ...(await buildUi(path.join(folder, "ui"))),
      server: { proxy: { "/__termix_api/30001": { target: api } } },
      preview: { port, strictPort: true },
    });
    return { url: `http://localhost:${port}`, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

// Its own process, so Playwright's loader stays away from the Vite build.
if (process.send) {
  const server = await startServer(Number(process.argv[2]) || undefined);
  const end = () =>
    void server.stop().finally(() => {
      process.exit(0);
    });
  process.once("disconnect", end);
  process.on("SIGINT", () => {});
  process.send({ url: server.url });
}
