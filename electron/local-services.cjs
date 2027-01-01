// The embedded backend and the plugin processes it asks for: start, status
// and stop.

const fs = require("fs");
const net = require("net");
const path = require("path");
const { getUnpackedAppRoot } = require("./backend-paths.cjs");
const {
  classifyBackendFailure,
  failureLines,
} = require("./backend-failure.cjs");
const { errorMessage } = require("./error-text.cjs");
const {
  isAlive,
  isBackendProcess,
  killProcessTree,
  stopBackendProcess,
  wrapUtilityProcess,
} = require("./backend-process.cjs");
const { checkRuntime } = require("./plugin-runtime.cjs");
const { createPluginSandboxHost } = require("./plugin-sandbox.cjs");
const pluginNodePin = require("./plugin-node.json");

const DEFAULT_PORT = 30001;
const READY_TIMEOUT_MS = 15000;
// Enough of the end of the output to tell why a start failed.
const OUTPUT_TAIL = 8192;
// The backend leaves with this to be started again (utils/restart.ts).
const RESTART_EXIT_CODE = 75;
// A crash after this long is not a failed start, so the backend starts again.
const STEADY_MS = 60_000;

/**
 * @param {number} port
 * @returns {Promise<number | null>}
 */
function canListenOn(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => resolve(null));
    probe.listen(port, "127.0.0.1", () => {
      const address = probe.address();
      const bound = typeof address === "object" ? address?.port : null;
      probe.close(() => resolve(bound ?? null));
    });
  });
}

/**
 * 30001 when it is free, otherwise any free port. Only the desktop app talks
 * to this backend, so the number itself does not matter.
 * @param {import("./types").Log} log
 */
async function findBackendPort(log, preferred = DEFAULT_PORT) {
  if (await canListenOn(preferred)) return preferred;
  const fallback = await canListenOn(0);
  if (!fallback) return preferred;
  log(`Port ${preferred} is in use, starting the backend on ${fallback}`);
  return fallback;
}

/**
 * @param {{
 *   electron: Pick<import("./types").ElectronModule, "app" | "utilityProcess" | "MessageChannelMain">,
 *   state: Pick<import("./types").AppState, "backendPort">,
 *   appRoot: string,
 *   isDev: boolean,
 *   launchSecret: string,
 *   onRequest: (message: unknown, sender: import("./types").BackendChild) => unknown,
 *   log: import("./types").Log,
 *   findRuntime?: typeof checkRuntime,
 * }} deps
 */
function createBackendService({
  electron: { app, utilityProcess, MessageChannelMain },
  state,
  appRoot,
  isDev,
  launchSecret,
  onRequest,
  log,
  findRuntime = checkRuntime,
}) {
  const userData = app.getPath("userData");
  const pidFile = path.join(userData, "backend.pid");
  const backendDir = path.join(appRoot, "dist", "backend", "backend");

  /** @type {import("./types").BackendChild | null} */
  let child = null;
  /** @type {ReturnType<typeof createPluginSandboxHost> | null} */
  let pluginSandbox = null;
  /** @type {Promise<void> | null} */
  let stopping = null;
  let startFailed = false;
  let pluginsListed = false;
  // An exit the app asked for is not a crash.
  let stopRequested = false;
  // Why the backend died, once it has. The page polls this to tell a slow
  // start from one that is never coming back.
  /** @type {import("./types").BackendFailure | null} */
  let failure = null;

  const dataDir = path.join(userData, "server-data");

  function clearPidFile() {
    fs.rmSync(pidFile, { force: true });
  }

  /**
   * An app that was killed never stopped its backend, which then still holds
   * its port and data. Its pid was noted at start.
   */
  function reapOrphan() {
    let pid;
    try {
      pid = parseInt(fs.readFileSync(pidFile, "utf8").trim(), 10);
    } catch {
      return;
    }
    if (!Number.isInteger(pid) || pid <= 0) return;
    if (isAlive(pid) && isBackendProcess(pid)) {
      log(
        `Found orphaned backend process from a previous session (pid ${pid}), terminating it before starting a new one`,
      );
      killProcessTree(pid);
    }
    clearPidFile();
  }

  /** @type {ReturnType<typeof checkRuntime> | null} */
  let runtime = null;
  // Checking it reads all of it, so once.
  const getRuntime = () =>
    (runtime ??= findRuntime({
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      appRoot,
      appBundle:
        process.platform === "darwin" && app.isPackaged
          ? path.resolve(process.execPath, "..", "..", "..")
          : null,
    }));

  /**
   * Whether the backend will convert a database, which needs the plugin
   * runtime. Checking that one reads all of it, so only then.
   * @param {string} dir
   */
  function needsSqliteConversion(dir) {
    const plain = path.join(dir, "db.sqlite");
    const old = `${plain}.encrypted`;
    if (!fs.existsSync(`${plain}.pages`)) {
      return fs.existsSync(old) || fs.existsSync(plain);
    }
    // 26.12 ran again since: sqlite-convert.ts notes what it converted here.
    try {
      const { size, mtimeMs } = fs.statSync(old);
      const mark = JSON.parse(fs.readFileSync(`${plain}.pages.source`, "utf8"));
      return size !== mark.size || mtimeMs !== mark.mtimeMs;
    } catch {
      return false;
    }
  }

  /** @param {string} dir */
  function backendEnv(dir) {
    return {
      ...process.env,
      DATA_DIR: dir,
      NODE_ENV: "production",
      ELECTRON_EMBEDDED: "true",
      TERMIX_CONVERSION_NODE: needsSqliteConversion(dir)
        ? (getRuntime().node ?? "")
        : "",
      TERMIX_DESKTOP_LAUNCH_SECRET: launchSecret,
      PORT: String(state.backendPort),
      EMBEDDED_BACKEND_PORT: String(state.backendPort),
      ELECTRON_USER_DATA: userData,
      VERSION: app.getVersion(),
      // Plugin processes run on the app's pinned Node, not Electron's.
      TERMIX_PLUGIN_NODE_MAJOR: pluginNodePin.version.split(".")[0],
    };
  }

  /**
   * Resolves true once the backend is up, or after a while when it is slow,
   * and false when it could not start.
   * @returns {Promise<boolean>}
   */
  async function start() {
    try {
      reapOrphan();
    } catch (error) {
      log("Could not check for an old backend:", errorMessage(error));
    }
    failure = null;
    pluginsListed = false;
    stopRequested = false;
    startFailed = false;

    const entry = path.join(backendDir, "starter.js");
    if (!fs.existsSync(entry)) {
      log("Backend entry not found:", entry);
      failure = { reason: "crashed", port: null };
      return false;
    }
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.accessSync(dataDir, fs.constants.R_OK | fs.constants.W_OK);
    } catch (error) {
      log("The data folder can't be used:", errorMessage(error));
      return fail("data-folder", error);
    }
    try {
      return await run(entry);
    } catch (error) {
      log("Failed to start backend process:", errorMessage(error));
      return fail("crashed", error);
    }
  }

  /**
   * @param {string} reason
   * @param {unknown} error
   */
  function fail(reason, error) {
    failure = { reason, port: null, lines: failureLines(errorMessage(error)) };
    startFailed = true;
    return false;
  }

  /**
   * @param {string} entry
   * @returns {Promise<boolean>}
   */
  function run(entry) {
    log("Starting embedded backend server...", { entry, dataDir });
    const startedAt = Date.now();

    // A utility process runs Node without the runAsNode fuse, so that fuse
    // stays off and the app binary can never be used as a plain node.
    const spawned = wrapUtilityProcess(
      utilityProcess.fork(entry, [], {
        // A process can't start in a folder inside the asar.
        cwd: getUnpackedAppRoot(backendDir),
        env: backendEnv(dataDir),
        stdio: "pipe",
        serviceName: "Termix backend",
        // A plugin process must not be able to open the backend's inspector.
        execArgv: ["--disable-sigusr1"],
      }),
    );
    child = spawned;

    pluginSandbox?.stopAll();
    const sandbox = createPluginSandboxHost({
      MessageChannelMain,
      backendDir,
      dataRoot: dataDir,
      mas: process.mas === true,
      getRuntime,
      log,
    });
    pluginSandbox = sandbox;

    spawned.once("spawn", () => {
      log("Backend process spawned, pid:", spawned.pid);
      try {
        fs.writeFileSync(pidFile, String(spawned.pid));
      } catch {
        // Only means the next start can't end this backend after a crash.
      }
    });

    return new Promise((resolve) => {
      let settled = false;
      /**
       * @param {boolean} up
       * @param {string} [why]
       */
      const settle = (up, why) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (why) log(why);
        resolve(up);
      };
      const timeout = setTimeout(
        () => settle(true, "Backend ready timeout (15s), proceeding anyway..."),
        READY_TIMEOUT_MS,
      );

      let stderrTail = "";
      // Both streams, for the lines the failure screen shows.
      let outputTail = "";
      spawned.stdout?.on("data", (data) => {
        const text = data.toString();
        outputTail = (outputTail + text).slice(-OUTPUT_TAIL);
        log("[backend]", text.trim());
        if (text.includes("started successfully")) {
          settle(true, "Backend ready signal received");
        }
      });
      spawned.stderr?.on("data", (data) => {
        const text = data.toString();
        stderrTail = (stderrTail + text).slice(-OUTPUT_TAIL);
        outputTail = (outputTail + text).slice(-OUTPUT_TAIL);
        log("[backend:stderr]", text.trim());
      });

      spawned.on("message", (message) => {
        if (sandbox.handle(message, spawned)) return;
        if (message?.type === "plugins-listed") {
          pluginsListed = true;
          log("Backend listed its plugins");
          return;
        }
        if (message?.type === "backend-ready") {
          settle(true, "Backend ready signal received via IPC");
        }
        void onRequest(message, spawned);
      });

      spawned.on("exit", (code) => {
        log(`Backend process exited with code ${code}`);
        sandbox.stopAll();
        if (!settled && code !== 0) startFailed = true;
        // The ready timeout is only a guess, so an exit long after it counts
        // too. Past stop(), every exit means the backend is gone for good.
        const again =
          !stopRequested &&
          (code === RESTART_EXIT_CODE || Date.now() - startedAt > STEADY_MS);
        if (!stopRequested && !again) {
          failure = classifyBackendFailure(stderrTail, outputTail);
          log("Backend failure classified as:", failure.reason);
        }
        child = null;
        clearPidFile();
        settle(false);
        if (again) {
          log("Starting the backend again");
          void start();
        }
      });

      // A utility process reports a fatal V8 error here, not an Error.
      spawned.on("error", (error) => {
        log(
          "Failed to start backend process:",
          error?.message || error?.type || String(error),
        );
        failure = { reason: "crashed", port: null };
        child = null;
        settle(false);
      });
    });
  }

  /** Resolves once the backend and everything it started are gone. */
  function stop() {
    if (stopping) return stopping;
    const running = child;
    if (!running) return Promise.resolve();

    log("Stopping embedded backend server...");
    stopRequested = true;
    stopping = stopBackendProcess(running, { log }).then((how) => {
      log(`Embedded backend stopped (${how})`);
      if (child === running) child = null;
      clearPidFile();
      stopping = null;
    });
    return stopping;
  }

  return {
    start,
    stop,

    /** The checked Node that plugins run on, or null when it can't be used. */
    bundledNode: () => getRuntime().node ?? null,

    /**
     * Holds the quit back until the backend is gone, or it and its plugins
     * keep their ports after the window closed.
     * @param {{ preventDefault: () => void }} event
     */
    holdQuit(event) {
      if (!child) return;
      event.preventDefault();
      if (stopping) return;
      void stop().finally(() => {
        child = null;
        app.quit();
      });
    },

    status() {
      return {
        running: child !== null && !child.killed && !startFailed,
        failure,
        // Null in dev, where the dev runner owns the backend.
        pluginsListed: isDev ? null : pluginsListed,
        dataDir: isDev ? null : dataDir,
      };
    },
  };
}

module.exports = { createBackendService, findBackendPort, DEFAULT_PORT };
