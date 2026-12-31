// Starts each plugin backend of the embedded server. The app's fuses stop
// the backend from running Node scripts itself, and Electron's own utility
// processes ignore Node's permission flags, so main runs the pinned Node the
// app ships (the same major as the server image) inside the OS sandbox
// helper, with the same flags the Docker launcher uses. Main checks each
// request with the launcher's rules, then hands the backend a MessagePort
// that carries the child's stdio frames. Main only splits frames, it never
// decodes what a plugin sends.

const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const { getUnpackedAppRoot } = require("./backend-paths.cjs");
const { errorMessage } = require("./error-text.cjs");

const SANDBOX_MESSAGE = "tmx-sandbox";

/** @param {string} file */
function realPath(file) {
  try {
    return fs.realpathSync(file);
  } catch {
    return file;
  }
}

/**
 * @typedef {object} Backend the process that asks for plugins
 * @property {(message: object, transfer?: import("electron").MessagePortMain[]) => void} postMessage
 *
 * @typedef {typeof import("../src/backend/plugins/sandbox/launcher/policy.js")} Policy
 * @typedef {typeof import("../src/backend/plugins/sandbox/frames.js")} Frames
 * @typedef {typeof import("../src/backend/plugins/sandbox/output-lines.js")} OutputLines
 */

/**
 * @param {{
 *   MessageChannelMain: typeof import("electron").MessageChannelMain,
 *   backendDir: string,
 *   dataRoot: string,
 *   getRuntime: () => import("./plugin-runtime.cjs").PluginRuntime,
 *   spawnProcess?: (command: string, args: string[], options: any) => import("child_process").ChildProcessWithoutNullStreams,
 *   platform?: string,
 *   mas?: boolean,
 *   env?: NodeJS.ProcessEnv,
 *   log?: import("./types").Log,
 *   loadPolicy?: () => Policy,
 *   loadFrames?: () => Frames,
 *   loadOutput?: () => OutputLines,
 * }} deps
 */
function createPluginSandboxHost(deps) {
  const {
    MessageChannelMain,
    backendDir,
    dataRoot,
    spawnProcess = require("child_process").spawn,
    getRuntime,
    platform = process.platform,
    mas = false,
    env = process.env,
    log = () => {},
    loadPolicy = () =>
      require(
        path.join(backendDir, "plugins", "sandbox", "launcher", "policy.js"),
      ),
    loadFrames = () =>
      require(path.join(backendDir, "plugins", "sandbox", "frames.js")),
    loadOutput = () =>
      require(path.join(backendDir, "plugins", "sandbox", "output-lines.js")),
  } = deps;
  // The pinned Node can't read the asar. What main itself loads stays in it,
  // where the app's integrity check covers it.
  const diskDir = getUnpackedAppRoot(backendDir);
  const childDir = path.join(diskDir, "plugins", "sandbox", "child");
  const runtimeScript = path.join(childDir, "runtime.js");
  const harden = path.join(childDir, "harden.js");
  /** @type {Map<string, import("child_process").ChildProcessWithoutNullStreams>} */
  const children = new Map();
  /** @type {Policy | null} */
  let policy = null;
  /** @type {Frames | null} */
  let frames = null;
  /** @type {OutputLines | null} */
  let outputLines = null;
  /** @type {import("./plugin-runtime.cjs").PluginRuntime | null} */
  let runtime = null;

  /**
   * @param {Backend} backend
   * @param {object} message
   * @param {import("electron").MessagePortMain[]} [transfer]
   */
  function reply(backend, message, transfer) {
    try {
      backend.postMessage(
        { type: SANDBOX_MESSAGE, ...message },
        transfer ?? [],
      );
    } catch (error) {
      log("plugin sandbox reply failed:", errorMessage(error));
    }
  }

  /**
   * What the child gets: the checked env and the few paths Windows needs
   * (an AppContainer can't start without LOCALAPPDATA).
   * @param {Record<string, string>} requestEnv
   */
  function childEnv(requestEnv) {
    const out = { ...requestEnv };
    if (platform === "win32") {
      for (const name of ["SystemRoot", "windir", "LOCALAPPDATA"]) {
        if (env[name]) out[name] = env[name];
      }
    }
    return out;
  }

  /**
   * @param {Backend} backend
   * @param {any} request
   */
  function spawn(backend, request) {
    const id = String(request.id ?? "");
    const rules = (policy ??= loadPolicy());
    const wire = (frames ??= loadFrames());
    const output = (outputLines ??= loadOutput());
    if (children.has(id) || !rules.isPluginId(String(request.pluginId ?? ""))) {
      reply(backend, { op: "error", id, message: "bad request" });
      return;
    }
    const verdict = rules.validateSpawn(request, {
      hardenUrl: pathToFileURL(harden).href,
      dataRoot,
    });
    if (!verdict.ok) {
      log("refused a plugin start:", verdict.reason);
      reply(backend, { op: "error", id, message: verdict.reason });
      return;
    }
    runtime ??= getRuntime();
    const { node, jail } = runtime;
    if (runtime.error || !node || !jail) {
      const message = runtime.error ?? "The plugin runtime is missing";
      log("plugin runtime:", message);
      reply(backend, { op: "error", id, message });
      return;
    }

    // The runtime's own folder and the package.json above it (dist/backend),
    // where Node's module type lookup stops. Without it the lookup climbs to
    // folders the fence keeps closed and fails there.
    const jailPolicy = rules.buildJailPolicy(request, [
      path.dirname(runtimeScript),
      path.resolve(diskDir, "..", "package.json"),
    ]);
    const nodeArgs = [
      ...request.execArgv,
      // An AppContainer can't read the attributes of C:\ and other parents,
      // which Node's real path walk needs. The packaged app has no links.
      ...(platform === "win32"
        ? ["--preserve-symlinks", "--preserve-symlinks-main"]
        : []),
      // Its real path: Node resolves the main script through every link on
      // the way (macOS /var is one), and reading a link needs its own grant.
      realPath(runtimeScript),
      wire.STDIO_FLAG,
    ];
    const args = [
      ...(mas ? ["--no-seatbelt"] : []),
      JSON.stringify(jailPolicy),
      "--",
      node,
      ...nodeArgs,
    ];

    let child;
    try {
      fs.mkdirSync(String(request.dataDir), { recursive: true });
      child = spawnProcess(jail, args, {
        cwd: String(request.dataDir),
        env: childEnv(request.env),
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch (error) {
      reply(backend, { op: "error", id, message: errorMessage(error) });
      return;
    }
    children.set(id, child);
    let started = false;
    const { port1, port2 } = new MessageChannelMain();

    child.once("error", (error) => {
      if (started) return;
      children.delete(id);
      port1.close();
      reply(backend, { op: "error", id, message: error.message });
    });
    child.once("spawn", () => {
      started = true;
      port1.on("message", (event) => {
        try {
          child.stdin.write(wire.encodeFrame(Buffer.from(event.data)));
        } catch {
          // the child is gone; its exit is reported below
        }
      });
      port1.start();
      reply(backend, { op: "spawned", id, pid: child.pid }, [port2]);
    });
    child.stdin.on("error", () => {});

    const reader = new wire.FrameReader(
      (/** @type {Buffer} */ payload) => port1.postMessage(payload),
      (/** @type {Error} */ error) => {
        log(`plugin ${request.pluginId} broke its channel:`, error.message);
        child.kill();
      },
    );
    child.stdout.on("data", (chunk) => reader.push(chunk));

    output.readLines(
      child.stderr,
      (/** @type {string} */ line) =>
        reply(backend, {
          op: "log",
          id,
          stream: "err",
          line: line.slice(0, 4000),
        }),
      output.FORWARDED_LINES_PER_MINUTE,
    );

    child.once("exit", (code, signal) => {
      children.delete(id);
      port1.close();
      if (!started) return;
      reply(backend, {
        op: "exit",
        id,
        code: typeof code === "number" ? code : null,
        signal: signal ?? null,
      });
    });
  }

  return {
    /**
     * True when the message was a sandbox message and was handled.
     * @param {any} message
     * @param {Backend} backend
     */
    handle(message, backend) {
      if (!message || message.type !== SANDBOX_MESSAGE) return false;
      if (message.op === "spawn") spawn(backend, message);
      else if (message.op === "kill") children.get(String(message.id))?.kill();
      return true;
    },
    stopAll() {
      for (const child of children.values()) {
        try {
          child.kill();
        } catch {
          // already gone
        }
      }
      children.clear();
    },
  };
}

module.exports = { createPluginSandboxHost, SANDBOX_MESSAGE };
