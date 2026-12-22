import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import path from "node:path";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  getGlobalLogLevel,
  setGlobalLogLevel,
  systemLogger,
} from "../src/backend/utils/logger";

const starter = readFileSync(
  new URL("../src/backend/starter.ts", import.meta.url),
  "utf8",
);
// Start-up from the HTTP server to the end, with its imports stubbed.
const boot = starter
  .slice(
    starter.indexOf(
      'const { serverReady } = await import("./database/database.js");',
    ),
    starter.lastIndexOf(
      "if (process.env.TERMIX_DEV_RELOAD",
      starter.indexOf("const { listenForDevReloads }"),
    ),
  )
  .replaceAll("await import(", "await load(");

const main = readFileSync(
  new URL("../electron/main.cjs", import.meta.url),
  "utf8",
);
const startBackend = main.slice(
  main.indexOf("function startBackendServer()"),
  main.indexOf("function clearBackendPidFile()"),
);

function start(legacySnapshot = false) {
  const child = Object.assign(new EventEmitter(), {
    stdout: new EventEmitter(),
    stderr: new EventEmitter(),
    pid: 123,
  });
  const handleBackendRequest = vi.fn();
  const forked = vi.fn(() => child);
  const context = {
    reapOrphanedBackendProcess: vi.fn(),
    getBackendPaths: () => ({ entryPath: "/backend.js", backendCwd: "/app" }),
    getBackendDataDir: () => "/data",
    getBackendPidFilePath: () => "/data/backend.pid",
    clearBackendPidFile: vi.fn(),
    classifyBackendFailure: () => ({ reason: "crashed", port: null }),
    logToFile: vi.fn(),
    fs: {
      existsSync: (file: string) =>
        !legacySnapshot || !file.endsWith("db.sqlite.pages"),
      statSync: () => ({ isDirectory: () => true }),
      writeFileSync: vi.fn(),
    },
    utilityProcess: { fork: forked },
    wrapUtilityProcess: (proc: unknown) => proc,
    pluginSandbox: null,
    createPluginSandboxHost: () => ({ handle: () => false, stopAll: vi.fn() }),
    MessageChannelMain: class {},
    checkRuntime: vi.fn(() => ({ node: "/verified/node" })),
    pluginNodePin: { version: "26.13.1" },
    path,
    app: {
      isPackaged: true,
      getVersion: () => "2.9.0",
      getPath: () => "/user-data",
    },
    process: { env: { LOG_LEVEL: "error" } },
    isDev: false,
    appRoot: "/app",
    BACKEND_STDERR_TAIL_LIMIT: 4096,
    backendPort: 30001,
    LAUNCH_SECRET: "launch-secret",
    handleBackendRequest,
    setTimeout,
    clearTimeout,
  };
  const ready = runInNewContext(
    `${startBackend}\nstartBackendServer()`,
    context,
  ) as Promise<boolean>;
  const settled = vi.fn();
  void ready.then(settled);
  return { child, ready, settled, handleBackendRequest, forked, context };
}

afterEach(() => vi.useRealTimers());

describe("embedded backend readiness", () => {
  it("hands the backend this launch's secret", () => {
    const { forked } = start();
    const options = (forked.mock.calls[0] as unknown[])[2] as {
      env: Record<string, string>;
    };
    expect(options.env.TERMIX_DESKTOP_LAUNCH_SECRET).toBe("launch-secret");
  });

  it("passes the verified runtime for a legacy database conversion", () => {
    const { forked } = start(true);
    const options = (forked.mock.calls[0] as unknown[])[2] as {
      env: Record<string, string>;
    };
    expect(options.env.TERMIX_CONVERSION_NODE).toBe("/verified/node");
  });

  it("starts immediately on IPC readiness without any success log", async () => {
    vi.useFakeTimers();
    const { child, settled } = start();
    child.emit("message", { type: "backend-ready" });
    await Promise.resolve();
    expect(settled).toHaveBeenCalledWith(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not mistake another IPC request for readiness", async () => {
    vi.useFakeTimers();
    const { child, settled, handleBackendRequest } = start();
    const request = { type: "backend-request", channel: "sync-proxy-config" };
    child.emit("message", request);
    await Promise.resolve();
    expect(handleBackendRequest).toHaveBeenCalledWith(request);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(settled).toHaveBeenCalledWith(true);
  });

  it("remembers when the backend has listed its plugins, for the renderer", async () => {
    vi.useFakeTimers();
    const { child, context, settled, handleBackendRequest } = start();
    const state = context as { backendPluginsListed?: boolean };
    expect(state.backendPluginsListed).toBe(false);
    child.emit("message", { type: "backend-ready" });
    await Promise.resolve();
    expect(settled).toHaveBeenCalledWith(true);
    expect(state.backendPluginsListed).toBe(false);

    child.emit("message", { type: "plugins-listed" });
    expect(state.backendPluginsListed).toBe(true);
    expect(handleBackendRequest).not.toHaveBeenCalledWith({
      type: "plugins-listed",
    });
  });

  it("preserves the legacy success log and tolerates duplicate ready signals", async () => {
    vi.useFakeTimers();
    const { child, settled } = start();
    child.stdout.emit(
      "data",
      Buffer.from("Termix backend started successfully"),
    );
    child.emit("message", { type: "backend-ready" });
    await Promise.resolve();
    expect(settled).toHaveBeenCalledExactlyOnceWith(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["exit", "error"])(
    "reports %s before readiness as a failed start",
    async (event) => {
      vi.useFakeTimers();
      const { child, ready } = start();
      child.emit(event, event === "exit" ? 1 : new Error("spawn failed"));
      await expect(ready).resolves.toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    },
  );
});

function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const READY = { type: "backend-ready" };
const LISTED = { type: "plugins-listed" };

/**
 * Runs start-up from the HTTP server on, holding the server, plugin
 * discovery and plugin activation each until a test lets it go.
 */
function runBoot(env: Record<string, string>) {
  const http = gate();
  const discovery = gate();
  const activation = gate();
  const send = vi.fn(() => !!env.ELECTRON_EMBEDDED || !!env.TERMIX_DEV_RELOAD);
  const initializePlugins = vi.fn(
    async (options: { onListed?: () => void }) => {
      await discovery.opened;
      // Where initializePlugins has listed the plugins it is about to start.
      options.onListed?.();
      await activation.opened;
      return [];
    },
  );
  const noop = () => {};
  const modules: Record<string, unknown> = {
    "./database/database.js": { serverReady: http.opened },
    "./utils/known-permissions.js": { primeKnownPermissions: async () => {} },
    "./database/repositories/factory.js": {
      getCurrentSettingValue: () => null,
    },
    "./notify/admin-alerts.js": { startAdminAlerts: noop },
    "./plugins/sandbox/memory.js": { startMemoryWatch: noop },
    "./utils/audit-chain.js": { startAuditChainChecks: noop },
    "./auth/admin-holds.js": { startAdminHolds: noop },
    "./recovery/requests.js": { startRecoveryWatch: noop },
    "./operations/maintenance.js": {
      startOperationsMaintenance: async () => {},
    },
    "./plugins/index.js": { initializePlugins },
    "./upgrade/boot-migrations.js": { runPluginDataMigrations: async () => {} },
    "./hosts/sources/schedule.js": { startHostSourceSchedule: noop },
    "./plugins/auto-update.js": { startPluginAutoUpdate: noop },
    "./plugins/revocations.js": { startTrustChecks: noop },
    "./updates/desktop-update-check.js": { startDesktopUpdateCheck: noop },
    "./upgrade/old-plugins/index.js": { afterGoodStart: async () => {} },
  };
  const imported: string[] = [];
  const finished = vi.fn();
  const done = (
    runInNewContext(`(async () => { ${boot} })()`, {
      load: async (name: string) => {
        imported.push(name);
        return modules[name];
      },
      process: { env },
      sendToParent: send,
      systemLogger,
      setGlobalLogLevel,
      getErrorMessage: String,
      initStartTime: Date.now(),
      freshInstall: false,
      Date,
    }) as Promise<void>
  ).then(finished);
  const sent = () => send.mock.calls.map((call) => (call as unknown[])[0]);
  return {
    http,
    discovery,
    activation,
    send,
    sent,
    initializePlugins,
    modules,
    imported,
    finished,
    done,
  };
}

describe("backend readiness announcement", () => {
  it.each(["warn", "error"])(
    "tells the desktop app once HTTP is up, then once plugins are listed, with %s logging",
    async (level) => {
      const original = getGlobalLogLevel();
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      try {
        setGlobalLogLevel(level);
        const run = runBoot({ ELECTRON_EMBEDDED: "true" });
        await settle();
        expect(run.sent()).toEqual([]);

        run.http.open();
        await settle();
        expect(run.initializePlugins).toHaveBeenCalledOnce();
        // The window opens while plugins are still being found.
        expect(run.sent()).toEqual([READY]);
        expect(log).not.toHaveBeenCalled();

        run.discovery.open();
        await settle();
        expect(run.sent()).toEqual([READY, LISTED]);
        expect(run.finished).not.toHaveBeenCalled();

        run.activation.open();
        await run.done;
        expect(run.sent()).toEqual([READY, LISTED]);
        // A missing stub would be swallowed by start-up's own catch.
        expect(run.imported.filter((name) => !(name in run.modules))).toEqual(
          [],
        );
      } finally {
        setGlobalLogLevel(original);
        log.mockRestore();
      }
    },
  );

  it("keeps dev.mjs waiting until plugins have started", async () => {
    const run = runBoot({
      ELECTRON_EMBEDDED: "true",
      TERMIX_DEV_RELOAD: "true",
    });
    run.http.open();
    run.discovery.open();
    await settle();
    expect(run.sent()).not.toContainEqual(READY);

    run.activation.open();
    await run.done;
    // dev.mjs ignores plugins-listed.
    expect(run.sent()).toEqual([LISTED, READY]);
  });

  it("tells the desktop app the plugins are listed when the plugin runtime fails", async () => {
    const run = runBoot({ ELECTRON_EMBEDDED: "true" });
    run.initializePlugins.mockRejectedValueOnce(new Error("broken"));
    run.http.open();
    await run.done;
    expect(run.sent()).toEqual([READY, LISTED]);
  });

  it("sends nothing from the standalone backend", async () => {
    const run = runBoot({});
    run.http.open();
    run.discovery.open();
    run.activation.open();
    await run.done;
    expect(run.send).not.toHaveBeenCalled();
  });
});
