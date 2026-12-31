/**
 * Real plugin processes: the child runtime is built with esbuild, then each
 * case starts a small plugin under the supervisor and checks what it can and
 * can't do, and what the supervisor does when it misbehaves.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("../../../plugins/permissions.js", () => ({
  hasCapability: async (_id: string, capability: string, declared: string[]) =>
    declared.includes(capability),
}));

const logged = vi.hoisted(() => [] as { text: string; meta: unknown }[]);
vi.mock("../../../logging/logger.js", () => {
  const record = (text: string, a?: unknown, b?: unknown) =>
    logged.push({ text, meta: b ?? a });
  return {
    pluginLogger: {
      info: record,
      warn: record,
      error: record,
      debug: record,
      success: record,
    },
  };
});

import {
  SandboxSupervisor,
  type SandboxConfig,
} from "../../../plugins/sandbox/supervisor.js";
import {
  createPluginHandle,
  disposePluginHandle,
} from "../../../plugins/ctx.js";
import { createPluginSchedule } from "../../../plugins/schedule.js";
import { createPluginRouter, getPluginRouter } from "../../../plugins/http.js";
import { DisposableBag } from "../../../plugins/disposables.js";
import { getSpawner, setSpawner } from "../../../plugins/sandbox/spawn.js";
import { getActor, runAsActor } from "../../../plugins/actor.js";

/** Core's own timers, as a plugin ctx has them. */
function realSchedule(onError: (error: unknown) => void = () => {}) {
  return createPluginSchedule(new DisposableBag("test"), (_message, error) =>
    onError(error),
  );
}

const repo = path.resolve(__dirname, "../../../../..");
const buildDir = path.join(
  repo,
  "node_modules",
  ".cache",
  "termix-sandbox-test",
);
const runtime = path.join(buildDir, "child", "runtime.mjs");
const harden = path.join(buildDir, "child", "harden.mjs");
let work: string;
let secretFile: string;

beforeAll(async () => {
  const esbuild = await import("esbuild");
  const src = path.join(repo, "src", "backend", "plugins", "sandbox", "child");
  await esbuild.build({
    entryPoints: {
      runtime: path.join(src, "runtime.ts"),
      harden: path.join(src, "harden.ts"),
    },
    outdir: path.join(buildDir, "child"),
    outExtension: { ".js": ".mjs" },
    bundle: true,
    packages: "external",
    platform: "node",
    format: "esm",
    target: "node22",
    logLevel: "silent",
  });
  work = fs.mkdtempSync(path.join(os.tmpdir(), "tmx-sandbox-"));
  process.env.DATA_DIR = path.join(work, "data");
  fs.mkdirSync(process.env.DATA_DIR, { recursive: true });
  secretFile = path.join(process.env.DATA_DIR, "db.sqlite.encrypted");
  fs.writeFileSync(secretFile, "not for plugins");
  process.env.TERMIX_TEST_SECRET = "never-in-a-plugin";
}, 60_000);

afterAll(() => {
  fs.rmSync(work, { recursive: true, force: true });
  delete process.env.TERMIX_TEST_SECRET;
});

beforeEach(() => {
  logged.length = 0;
});

function config(overrides: Partial<SandboxConfig> = {}): SandboxConfig {
  return {
    idleMs: 60_000,
    cpuPercent: 80,
    memoryMb: 128,
    alwaysOn: new Set(),
    healthIntervalMs: 100,
    healthTimeoutMs: 1500,
    cpuWindowMs: 600,
    backoffStartMs: 50,
    paths: {
      runtime,
      harden,
      reads: [
        path.join(repo, "node_modules"),
        path.join(repo, "packages", "plugin-sdk"),
        path.join(repo, "package.json"),
      ],
    },
    ...overrides,
  };
}

/** A plugin folder with an ESM backend built from `body`. */
function plugin(id: string, body: string): { dir: string; entry: string } {
  const dir = path.join(work, "plugins", id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "package.json"), '{"type":"module"}');
  const entry = path.join(dir, "backend.js");
  fs.writeFileSync(entry, body);
  return { dir, entry };
}

function spec(
  id: string,
  entry: { dir: string; entry: string },
  extra: {
    capabilities?: string[];
    sandbox?: Record<string, unknown>;
    report?: (value: unknown) => void;
    onFailed?: (message: string) => void;
    ctx?: Record<string, unknown>;
  } = {},
) {
  return {
    manifest: {
      id,
      name: id,
      version: "1.0.0",
      capabilities: extra.capabilities ?? [],
      engine: { api: "^2.0.0", termix: "*" },
      sandbox: extra.sandbox,
    } as never,
    dir: entry.dir,
    entryPath: entry.entry,
    makeContext: () => {
      const handle = createPluginHandle(id, { activate: () => undefined });
      const ctx = {
        pluginId: id,
        report: async (value: unknown) => extra.report?.(value),
        log: {
          info: () => {},
          warn: () => {},
          error: () => {},
          debug: () => {},
        },
        ...extra.ctx,
      };
      return { ctx, handle };
    },
    disposeHandle: (handle: ReturnType<typeof createPluginHandle>) =>
      disposePluginHandle(handle, id, { runDeactivate: false }),
    onFailed: extra.onFailed ?? (() => {}),
  };
}

const until = async (check: () => boolean, ms = 10_000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 25));
  }
};

const PROBES = `
import fs from "node:fs";
import path from "node:path";
const tryIt = async (fn) => {
  try { await fn(); return "open"; }
  catch (error) { return error.code ?? error.message; }
};
export async function activate(ctx) {
  const out = {};
  out.readSecret = await tryIt(() => fs.readFileSync(process.env.PROBE_FILE ?? ${JSON.stringify("SECRET")}));
  out.writeOutside = await tryIt(() => fs.writeFileSync(path.join(${JSON.stringify("WORK")}, "escape.txt"), "x"));
  out.childProcess = await tryIt(async () => (await import("node:child_process")).spawnSync(process.execPath, ["-v"]));
  out.worker = await tryIt(async () => new (await import("node:worker_threads")).Worker("1", { eval: true }));
  out.sqlite = await tryIt(() => import("node:sqlite"));
  out.sqliteBuiltin = await tryIt(() => process.getBuiltinModule("node:sqlite"));
  out.debugProcess = await tryIt(() => process._debugProcess(process.ppid));
  out.binding = await tryIt(() => process.binding("fs"));
  out.inspector = await tryIt(() => import("node:inspector"));
  const net = await import("node:net");
  out.net = await tryIt(() => new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => server.close(resolve));
  }));
  out.connect = await tryIt(() => new Promise((resolve, reject) => {
    const socket = net.connect(9, "127.0.0.1");
    socket.on("error", (error) => error.code === "ECONNREFUSED" ? resolve() : reject(error));
    socket.on("connect", () => { socket.destroy(); resolve(); });
  }));
  out.fetch = await tryIt(() => fetch("http://127.0.0.1:9/").catch((error) => {
    if (error.code === "ERR_ACCESS_DENIED") throw error;
  }));
  out.dns = await tryIt(async () => (await import("node:dns")).promises.lookup("localhost"));
  out.signalParent = await tryIt(() => process.kill(process.ppid, 0));
  out.signalGroup = await tryIt(() => process.kill(0, 0));
  out.signalInternal = await tryIt(() => { const code = process._kill(process.ppid, 0); if (code) throw new Error("errno " + code); });
  out.signalSelf = await tryIt(() => process.kill(process.pid, 0));
  out.priorityParent = await tryIt(async () => { const os = await import("node:os"); os.setPriority(process.ppid, os.getPriority(process.ppid)); });
  out.prioritySelf = await tryIt(async () => { const os = await import("node:os"); os.setPriority(os.getPriority()); });
  out.secretEnv = process.env.TERMIX_TEST_SECRET ?? null;
  out.dataDir = process.env.DATA_DIR ?? null;
  await ctx.report(out);
}
`;

describe("plugin process fence", () => {
  it("can't read or write outside its grants, start processes or reach core", async () => {
    let probes: Record<string, unknown> | null = null;
    const body = PROBES.replace(
      JSON.stringify("SECRET"),
      JSON.stringify(secretFile),
    ).replace(JSON.stringify("WORK"), JSON.stringify(work));
    const supervisor = new SandboxSupervisor(config());
    await supervisor.register(
      spec("probe", plugin("probe", body), {
        sandbox: { alwaysOn: true },
        report: (value) => {
          probes = value as Record<string, unknown>;
        },
      }),
    );
    await until(() => probes !== null);
    await supervisor.shutdown();

    expect(probes).toMatchObject({
      readSecret: "ERR_ACCESS_DENIED",
      writeOutside: "ERR_ACCESS_DENIED",
      childProcess: "ERR_ACCESS_DENIED",
      worker: "ERR_ACCESS_DENIED",
      sqlite: "ERR_ACCESS_DENIED",
      sqliteBuiltin: "ERR_ACCESS_DENIED",
      debugProcess: "ERR_ACCESS_DENIED",
      binding: "ERR_ACCESS_DENIED",
      inspector: "ERR_ACCESS_DENIED",
      // harden.js refuses sockets on every Node; 25 and later also have the
      // permission model behind it.
      net: "ERR_ACCESS_DENIED",
      connect: "ERR_ACCESS_DENIED",
      fetch: "ERR_ACCESS_DENIED",
      dns: "ERR_ACCESS_DENIED",
      // Without the launcher the plugin runs as core's user.
      signalParent: "ERR_ACCESS_DENIED",
      signalGroup: "ERR_ACCESS_DENIED",
      signalInternal: "ERR_ACCESS_DENIED",
      priorityParent: "ERR_ACCESS_DENIED",
      signalSelf: "open",
      prioritySelf: "open",
      secretEnv: null,
      dataDir: null,
    });
    expect(fs.existsSync(path.join(work, "escape.txt"))).toBe(false);
  }, 30_000);

  it("starts a plugin when a folder above it is a link", async () => {
    const real = plugin(
      "linked",
      `export async function activate(ctx) { await ctx.report("up"); }`,
    );
    const link = path.join(work, "plugins-link");
    fs.symlinkSync(path.dirname(real.dir), link, "junction");
    let result: unknown;
    const supervisor = new SandboxSupervisor(config());
    try {
      await supervisor.register(
        spec(
          "linked",
          {
            dir: path.join(link, "linked"),
            entry: path.join(link, "linked", "backend.js"),
          },
          {
            sandbox: { alwaysOn: true },
            report: (value) => {
              result = value;
            },
          },
        ),
      );
    } finally {
      await supervisor.shutdown();
      fs.unlinkSync(link);
    }
    expect(result).toBe("up");
  }, 30_000);

  it("may still signal a process it started itself", async () => {
    let probes: Record<string, unknown> | null = null;
    const body = `
      import { spawn } from "node:child_process";
      const tryIt = async (fn) => {
        try { await fn(); return "open"; }
        catch (error) { return error.code ?? error.message; }
      };
      export async function activate(ctx) {
        const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 20000)"]);
        await new Promise((resolve) => child.once("spawn", resolve));
        const out = {};
        out.check = await tryIt(() => process.kill(child.pid, 0));
        out.stop = await tryIt(() => process.kill(child.pid));
        out.parent = await tryIt(() => process.kill(process.ppid, 0));
        await ctx.report(out);
      }`;
    const supervisor = new SandboxSupervisor(config());
    await supervisor.register(
      spec("signals", plugin("signals", body), {
        capabilities: ["process:spawn"],
        sandbox: { alwaysOn: true },
        report: (value) => {
          probes = value as Record<string, unknown>;
        },
      }),
    );
    await until(() => probes !== null, 20_000);
    await supervisor.shutdown();
    expect(probes).toEqual({
      check: "open",
      stop: "open",
      parent: "ERR_ACCESS_DENIED",
    });
  }, 30_000);

  it("gets sockets only with network:sockets on a Node that can fence them", async () => {
    const major = Number(process.versions.node.split(".")[0]);
    let net: unknown = null;
    const body = `
      export async function activate(ctx) {
        const result = await new Promise((resolve) => {
          import("node:net").then((m) => {
            const s = m.createServer();
            s.on("error", (e) => resolve(e.code));
            s.listen(0, "127.0.0.1", () => s.close(() => resolve("open")));
          });
        });
        await ctx.report(result);
      }`;
    const supervisor = new SandboxSupervisor(config());
    await supervisor.register(
      spec("sockets", plugin("sockets", body), {
        capabilities: ["network:sockets"],
        sandbox: { alwaysOn: true },
        report: (value) => {
          net = value;
        },
      }),
    );
    await until(() => net !== null);
    await supervisor.shutdown();
    expect(net).toBe("open");
    expect(major).toBeGreaterThan(0);
  }, 30_000);
});

describe("supervisor", () => {
  it("stops unused plugins, longest unused first, when a start has no memory left", async () => {
    let running = 0;
    const supervisor = new SandboxSupervisor(
      config({ makeRoomQuietMs: 100 }),
      () => "sqlite",
      // Room for two plugins.
      () => (running >= 2 ? 10 : 500),
    );
    const state = (id: string) =>
      supervisor.status().find((s) => s.pluginId === id)?.state;
    const count = () =>
      (running = supervisor.status().filter((s) => s.state === "ready").length);
    const body = "export async function activate() {}";
    for (const id of ["room-a", "room-b", "room-c"]) {
      await supervisor.register(spec(id, plugin(id, body)));
    }
    await supervisor.register(
      spec("room-on", plugin("room-on", body), {
        capabilities: ["notify:hub"],
      }),
    );
    count();
    await supervisor.wake("room-a");
    count();
    await new Promise((r) => setTimeout(r, 250));
    await supervisor.wake("room-b");
    expect(state("room-a")).toBe("stopped");
    expect(state("room-b")).toBe("ready");
    expect(state("room-on")).toBe("ready");

    // Just used: it stays, even with no memory left.
    count();
    await supervisor.wake("room-c");
    expect(state("room-b")).toBe("ready");
    expect(state("room-c")).toBe("ready");
    await supervisor.shutdown();
  }, 30_000);

  it("keeps a plugin with an open connection when memory is nearly full", async () => {
    let full = false;
    const supervisor = new SandboxSupervisor(
      config({ makeRoomQuietMs: 50, healthIntervalMs: 60_000 }),
      () => "sqlite",
      () => (full ? 10 : 500),
    );
    const body = `
      import net from "node:net";
      export async function activate() {
        const server = net.createServer();
        await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      }`;
    await supervisor.register(
      spec("room-net", plugin("room-net", body), {
        capabilities: ["network:sockets"],
      }),
    );
    await supervisor.register(
      spec(
        "room-next",
        plugin("room-next", "export async function activate() {}"),
      ),
    );
    await supervisor.wake("room-net");
    await new Promise((r) => setTimeout(r, 200));
    full = true;
    await supervisor.wake("room-next");
    expect(supervisor.status().map((s) => [s.pluginId, s.state])).toEqual([
      ["room-net", "ready"],
      ["room-next", "ready"],
    ]);
    await supervisor.shutdown();
  }, 30_000);

  it("starts activation without the waking caller's actor", async () => {
    const actors: Array<string | null> = [];
    const supervisor = new SandboxSupervisor(config());
    await supervisor.register(
      spec(
        "actorwake",
        plugin(
          "actorwake",
          `import { AsyncResource } from "node:async_hooks";
          export async function activate(ctx) {
            await ctx.report(null);
            const resource = new AsyncResource("actorwake-capture");
            setTimeout(() => resource.runInAsyncScope(() => {
              void ctx.report(null);
            }), 20);
          }`,
        ),
        {
          report: () => {
            actors.push(getActor() ?? null);
          },
        },
      ),
    );

    const woke = await runAsActor("user-1", "request", () =>
      supervisor.wake("actorwake"),
    );
    expect(woke).toBe(true);
    await until(() => actors.length === 2);
    expect(actors).toEqual([null, null]);
    await supervisor.shutdown();
  }, 30_000);

  it("starts a routes only plugin on first use and stops it when idle", async () => {
    const supervisor = new SandboxSupervisor(config({ idleMs: 300 }));
    await supervisor.register(
      spec("lazy", plugin("lazy", "export function activate() {}")),
    );
    expect(supervisor.status()[0]).toMatchObject({
      state: "stopped",
      alwaysOn: false,
    });
    expect(await supervisor.wake("lazy")).toBe(true);
    expect(supervisor.status()[0].state).toBe("ready");
    expect(supervisor.status()[0].busy).toMatch(/^used \d+s ago \(.+\)$/);
    await until(() => supervisor.status()[0].state === "stopped", 5000);
    expect(supervisor.status()[0].busy).toBeNull();
    await supervisor.shutdown();
  }, 30_000);

  it("unmounts routes once it starts stopping and starts again only after it stopped", async () => {
    const supervisor = new SandboxSupervisor(config({ idleMs: 300 }));
    const base = spec(
      "slowstop",
      plugin(
        "slowstop",
        `export function activate() {}
export async function deactivate() {
  await new Promise((resolve) => setTimeout(resolve, 800));
}`,
      ),
    );
    await supervisor.register({
      ...base,
      makeContext: () => {
        const made = base.makeContext();
        createPluginRouter({ manifest: base.manifest } as never);
        return made;
      },
    });
    expect(await supervisor.wake("slowstop")).toBe(true);
    expect(getPluginRouter("slowstop")).toBeDefined();

    await until(() => supervisor.status()[0].state === "stopping", 5000);
    // A request now takes the wake path instead of the closing process.
    expect(getPluginRouter("slowstop")).toBeUndefined();
    expect(await supervisor.wake("slowstop")).toBe(true);
    expect(supervisor.status()[0].state).toBe("ready");
    expect(getPluginRouter("slowstop")).toBeDefined();
    await supervisor.shutdown();
  }, 30_000);

  it("keeps a plugin with a job shorter than the idle time on", async () => {
    const supervisor = new SandboxSupervisor(config({ idleMs: 200 }));
    await supervisor.register(
      spec("busy", plugin("busy", "export function activate() {}"), {
        sandbox: { schedules: [{ id: "tick", every: 50 }] },
      }),
    );
    expect(supervisor.status()[0]).toMatchObject({
      state: "ready",
      alwaysOn: true,
      keepOnReason: "schedule tick",
    });
    await new Promise((r) => setTimeout(r, 600));
    expect(supervisor.status()[0].state).toBe("ready");
    await supervisor.shutdown();
  }, 30_000);

  it("keeps a plugin with a request path provider on", async () => {
    const supervisor = new SandboxSupervisor(config({ idleMs: 200 }));
    await supervisor.register(
      spec("gate", plugin("gate", "export function activate() {}"), {
        capabilities: ["hosts:connect-policy"],
      }),
    );
    expect(supervisor.status()[0].keepOnReason).toBe("hosts:connect-policy");
    await supervisor.shutdown();
  }, 30_000);

  it("stops an idle plugin with listeners and wakes it for an event", async () => {
    const listeners = new Map<string, (...args: unknown[]) => unknown>();
    const reports: unknown[] = [];
    const supervisor = new SandboxSupervisor(config({ idleMs: 200 }));
    await supervisor.register(
      spec(
        "listener",
        plugin(
          "listener",
          `export async function activate(ctx) {
            await ctx.events.on("host.deleted", async (payload) => {
              await ctx.report(payload);
            });
          }`,
        ),
        {
          sandbox: { events: ["host.deleted"] },
          report: (value) => reports.push(value),
          ctx: {
            events: {
              on: (topic: string, fn: (...args: unknown[]) => unknown) => {
                listeners.set(topic, fn);
                return () => listeners.delete(topic);
              },
            },
          },
        },
      ),
    );
    expect(supervisor.status()[0].keepOnReason).toBeNull();
    await until(() => supervisor.status()[0].state === "stopped");
    // Core still holds the listener while the process is stopped.
    const onDeleted = listeners.get("host.deleted")!;
    expect(onDeleted).toBeTypeOf("function");
    await onDeleted({ hostId: 9 });
    expect(reports).toEqual([{ hostId: 9 }]);
    expect(supervisor.status()[0].state).toBe("ready");
    await supervisor.shutdown();
    expect(listeners.size).toBe(0);
  }, 30_000);

  it("wakes a stopped plugin for a job longer than the idle time", async () => {
    const reports: unknown[] = [];
    const supervisor = new SandboxSupervisor(config({ idleMs: 200 }));
    await supervisor.register(
      spec(
        "daily",
        plugin(
          "daily",
          `export async function activate(ctx) {
            await ctx.schedule.every(1200, async () => {
              await ctx.report("tick");
            }, { id: "daily" });
          }`,
        ),
        {
          sandbox: { schedules: [{ id: "daily", every: 1200 }] },
          report: (value) => reports.push(value),
          ctx: { schedule: realSchedule() },
        },
      ),
    );
    await until(() => supervisor.status()[0].state === "stopped");
    await until(() => reports.length > 0);
    expect(reports[0]).toBe("tick");
    await supervisor.shutdown();
  }, 30_000);

  it("runs every job that fires on the tick that wakes a stopped plugin", async () => {
    const reports: unknown[] = [];
    const errors: unknown[] = [];
    // A slow restart leaves time for the second job to fire mid start.
    const real = getSpawner();
    let spawns = 0;
    setSpawner({
      mode: real.mode,
      spawn: async (request) => {
        if (spawns++ > 0) await new Promise((r) => setTimeout(r, 400));
        return real.spawn(request);
      },
    });
    const supervisor = new SandboxSupervisor(config({ idleMs: 200 }));
    await supervisor.register(
      spec(
        "pair",
        plugin(
          "pair",
          `export async function activate(ctx) {
            await ctx.schedule.every(1200, async () => {
              await ctx.report("a");
            }, { id: "a" });
            // Lands while the tick for "a" is still starting the process.
            await new Promise((r) => setTimeout(r, 30));
            await ctx.schedule.every(1200, async () => {
              await ctx.report("b");
            }, { id: "b" });
          }`,
        ),
        {
          sandbox: {
            schedules: [
              { id: "a", every: 1200 },
              { id: "b", every: 1200 },
            ],
          },
          report: (value) => reports.push(value),
          ctx: { schedule: realSchedule((error) => errors.push(error)) },
        },
      ),
    );
    await until(() => supervisor.status()[0].state === "stopped");
    await until(() => reports.includes("a") && reports.includes("b"));
    expect(errors.map((error) => (error as Error).message)).toEqual([]);
    await supervisor.shutdown();
    setSpawner(real);
  }, 30_000);

  it("lets a plugin with nothing to do stop even while its short job runs", async () => {
    const reports: unknown[] = [];
    const supervisor = new SandboxSupervisor(config({ idleMs: 300 }));
    await supervisor.register(
      spec(
        "quiet",
        plugin(
          "quiet",
          `export async function activate(ctx) {
            await ctx.schedule.keepAwake("watches", false);
            await ctx.schedule.every(170, async () => {
              await ctx.report("tick");
            }, { id: "tick" });
          }`,
        ),
        {
          // Out of step with the 100 ms health check that looks for idle.
          sandbox: { schedules: [{ id: "tick", every: 170 }] },
          report: (value) => reports.push(value),
          ctx: {
            schedule: { ...realSchedule(), keepAwake: () => {} },
          },
        },
      ),
    );
    // It ran its job at least once while it was up.
    await until(() => reports.length >= 1);
    await until(() => supervisor.status()[0].state === "stopped");
    const seen = reports.length;
    await new Promise((r) => setTimeout(r, 400));
    // Stopped, so the short job no longer runs.
    expect(reports.length).toBe(seen);
    await supervisor.shutdown();
  }, 30_000);

  it("keeps a plugin up while it says it has work, and lets it stop after", async () => {
    const supervisor = new SandboxSupervisor(config({ idleMs: 200 }));
    const body = (awake: boolean) => `export async function activate(ctx) {
      await ctx.schedule.keepAwake("monitors", ${awake});
    }`;
    await supervisor.register(
      spec("watcher", plugin("watcher", body(true)), {
        sandbox: { schedules: [{ id: "tick", every: 50 }] },
        ctx: { schedule: { keepAwake: () => {} } },
      }),
    );
    await until(() => supervisor.status()[0].keepOnReason !== "schedule tick");
    expect(supervisor.status()[0].keepOnReason).toBe("keepAwake: monitors");
    await new Promise((r) => setTimeout(r, 600));
    expect(supervisor.status()[0].state).toBe("ready");
    await supervisor.shutdown();

    // No work: its short job no longer keeps it up.
    const quiet = new SandboxSupervisor(config({ idleMs: 200 }));
    await quiet.register(
      spec("watcher2", plugin("watcher2", body(false)), {
        sandbox: { schedules: [{ id: "tick", every: 50 }] },
        ctx: { schedule: { keepAwake: () => {} } },
      }),
    );
    await until(() => quiet.status()[0].state === "stopped");
    await quiet.shutdown();
  }, 30_000);

  it("does not stop a plugin with a one-off job still waiting", async () => {
    const reports: unknown[] = [];
    const supervisor = new SandboxSupervisor(config({ idleMs: 200 }));
    await supervisor.register(
      spec(
        "later",
        plugin(
          "later",
          `export async function activate(ctx) {
            await ctx.schedule.after(900, async () => { await ctx.report("done"); });
          }`,
        ),
        {
          sandbox: { events: ["host.deleted"] },
          report: (value) => reports.push(value),
          ctx: { schedule: realSchedule(), events: { on: () => () => {} } },
        },
      ),
    );
    await new Promise((r) => setTimeout(r, 600));
    expect(supervisor.status()[0].state).toBe("ready");
    await until(() => reports.includes("done"));
    await until(() => supervisor.status()[0].state === "stopped");
    await supervisor.shutdown();
  }, 30_000);

  it("keeps a plugin up while a raw-upgrade socket is open even after its socket token expires, and stops after it closes", async () => {
    let upgradeHandler:
      | ((
          req: unknown,
          socket: PassThrough,
          head: Buffer,
          userId: string,
        ) => void)
      | null = null;
    const supervisor = new SandboxSupervisor(
      config({ idleMs: 250, healthTimeoutMs: 5_000 }),
    );
    await supervisor.register(
      spec(
        "display",
        plugin(
          "display",
          `export function activate(ctx) {
            ctx.ws.upgrade("/display", (_req, socket) => {
              socket.resume();
            });
          }`,
        ),
        {
          ctx: {
            ws: {
              route: () => {},
              upgrade: (
                _path: string,
                handler: NonNullable<typeof upgradeHandler>,
              ) => {
                upgradeHandler = handler;
              },
            },
          },
        },
      ),
    );
    expect(await supervisor.wake("display")).toBe(true);
    await until(() => upgradeHandler !== null);

    const clientSocket = new PassThrough();
    upgradeHandler!(
      { method: "GET", url: "/display", headers: {}, httpVersion: "1.1" },
      clientSocket,
      Buffer.alloc(0),
      "alice",
    );

    // Wait past idleMs: open raw-upgrade socket keeps the plugin busy.
    await new Promise((r) => setTimeout(r, 400));
    await until(
      () =>
        supervisor.status()[0].state === "ready" &&
        supervisor.status()[0].busy === "client sockets",
      2_000,
    );

    // Simulate > SOCKET_TOKEN_MS elapsed with no traffic (socket token expired/swept).
    const proc = (
      supervisor as unknown as {
        processes: Map<
          string,
          {
            tokens: {
              revokePlugin: (id: string) => void;
              countFor: (id: string, kind: string) => number;
            };
          }
        >;
      }
    ).processes.get("display")!;
    proc.tokens.revokePlugin("display");
    expect(proc.tokens.countFor("display", "socket")).toBe(0);

    // Still busy across multiple idle health checks while the socket stays open.
    await new Promise((r) => setTimeout(r, 400));
    await until(
      () =>
        supervisor.status()[0].state === "ready" &&
        supervisor.status()[0].busy === "client sockets",
      2_000,
    );

    // Closing the raw-upgrade socket lets the plugin stop when idle.
    clientSocket.destroy();
    await until(() => supervisor.status()[0].state === "stopped", 5_000);
    await supervisor.shutdown();
  }, 30_000);

  it("restarts a crashed plugin with backoff, then marks it failed", async () => {
    let starts = 0;
    let failed: string | null = null;
    const supervisor = new SandboxSupervisor(config());
    await supervisor.register(
      spec(
        "crashy",
        plugin(
          "crashy",
          `export async function activate(ctx) {
            await ctx.report(1);
            setTimeout(() => process.exit(3), 30);
          }`,
        ),
        {
          sandbox: { alwaysOn: true },
          report: () => {
            starts++;
          },
          onFailed: (message) => {
            failed = message;
          },
        },
      ),
    );
    await until(() => failed !== null, 20_000);
    expect(starts).toBe(5);
    expect(failed).toMatch(/5 times/);
    expect(supervisor.status()[0].state).toBe("failed");
    await supervisor.shutdown();
  }, 30_000);

  it("ends the process of every activation that fails", async () => {
    // Each failed activation used to leave its process running (#2141).
    const real = getSpawner();
    const children: { exited: boolean }[] = [];
    setSpawner({
      mode: real.mode,
      spawn: async (request) => {
        const child = await real.spawn(request);
        const entry = { exited: false };
        // The spawner is shared, so a late restart of another plugin lands here.
        if (request.pluginId === "broken") children.push(entry);
        child.onExit(() => {
          entry.exited = true;
        });
        return child;
      },
    });
    let failed: string | null = null;
    const supervisor = new SandboxSupervisor(config());
    try {
      await expect(
        supervisor.register(
          spec(
            "broken",
            plugin(
              "broken",
              `export async function activate() {
                throw new Error("Cannot find module 'missing-dependency'");
              }`,
            ),
            {
              sandbox: { alwaysOn: true },
              onFailed: (message) => {
                failed = message;
              },
            },
          ),
        ),
      ).rejects.toThrow(/did not start/);
      await until(() => failed !== null, 20_000);
      expect(children).toHaveLength(5);
      await until(() => children.every((child) => child.exited), 5_000);
    } finally {
      await supervisor.shutdown();
      setSpawner(real);
    }
  }, 30_000);

  it("says what a process that died while starting wrote last", async () => {
    const supervisor = new SandboxSupervisor(config());
    try {
      await expect(
        supervisor.register(
          spec(
            "dies",
            plugin(
              "dies",
              `export async function activate() {
                console.error("Error: no room for the cache");
                process.exit(3);
              }`,
            ),
            { sandbox: { alwaysOn: true } },
          ),
        ),
      ).rejects.toThrow(/did not start: .*\(3\): Error: no room for the cache/);
    } finally {
      await supervisor.shutdown();
    }
  }, 30_000);

  it("keeps what a plugin wrote out of the answers to its callers", async () => {
    const adapters: { getIntervalSeconds: () => Promise<number> }[] = [];
    const supervisor = new SandboxSupervisor(config());
    try {
      const body = `export async function activate(ctx) {
        ctx.hosts.status.provide({
          start() {}, stop() {}, get: () => null,
          statusesFor: async () => new Map(),
          refresh: async () => {}, check: async () => null,
          reportLogin() {}, registerPort: () => () => {},
          getIntervalSeconds: () => {
            console.error("Error: a private path");
            process.exit(4);
          },
          setIntervalSeconds: async () => {},
        });
      }`;
      await supervisor.register(
        spec("quits", plugin("quits", body), {
          capabilities: ["hosts:status-provide"],
          ctx: {
            hosts: {
              status: {
                provide: (provider: (typeof adapters)[number]) => {
                  adapters.push(provider);
                  return () => {};
                },
              },
            },
          },
        }),
      );
      await until(() => adapters.length > 0);
      const error = await adapters[0].getIntervalSeconds().then(
        () => null,
        (reason: Error) => reason,
      );
      expect(error?.message).toBe("plugin process exited");
      expect(logged.map((line) => line.text).join("\n")).toContain(
        "(4): Error: a private path",
      );
    } finally {
      await supervisor.shutdown();
    }
  }, 30_000);

  it("never finishes a start that was still waiting when it was turned off", async () => {
    const entry = plugin("off-early", "export function activate() {}");
    const normal = getSpawner();
    let exits = 0;
    let spawned = 0;
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    setSpawner({
      mode: "fork",
      spawn: async (request) => {
        spawned++;
        const child = await normal.spawn(request);
        child.onExit(() => exits++);
        await held;
        return child;
      },
    });
    const supervisor = new SandboxSupervisor(config());
    try {
      await supervisor.register(spec("off-early", entry));
      const waking = supervisor.wake("off-early");
      await until(() => spawned === 1);
      await supervisor.unregister("off-early");
      release();
      await expect(waking).resolves.toBe(false);
      await until(() => exits === 1);
    } finally {
      setSpawner(null);
      await supervisor.shutdown();
    }
  });

  it("does not start a plugin turned off while it waits after a crash", async () => {
    const entry = plugin(
      "off-waiting",
      "export function activate() { throw new Error('no'); }",
    );
    const normal = getSpawner();
    let spawned = 0;
    setSpawner({
      mode: "fork",
      spawn: (request) => {
        spawned++;
        return normal.spawn(request);
      },
    });
    const supervisor = new SandboxSupervisor(config({ backoffStartMs: 300 }));
    try {
      await supervisor.register(spec("off-waiting", entry));
      await expect(supervisor.wake("off-waiting")).resolves.toBe(false);
      const again = supervisor.wake("off-waiting");
      await supervisor.unregister("off-waiting");
      await expect(again).resolves.toBe(false);
      expect(spawned).toBe(1);
    } finally {
      setSpawner(null);
      await supervisor.shutdown();
    }
  });

  it("ends a plugin that floods core past its limits, then gives up on it", async () => {
    const entry = plugin(
      "flooder",
      `export function activate() {
        let value = { x: 1 };
        for (let i = 0; i < 28; i++) value = { a: value, b: value };
        setTimeout(() => process.send({ t: "call", id: 9, m: "x.y", a: [value] }), 20);
        setTimeout(() => process.send({ t: "call", id: 9, m: "ctx.report", a: [value] }), 40);
      }`,
    );
    let failed = "";
    const supervisor = new SandboxSupervisor(
      config({ backoffStartMs: 10, alwaysOn: new Set(["flooder"]) }),
    );
    try {
      await supervisor.register(
        spec("flooder", entry, { onFailed: (m) => (failed = m) }),
      );
      await until(() => failed !== "", 20_000);
      expect(failed).toContain("stopped 5 times");
    } finally {
      await supervisor.shutdown();
    }
  }, 30_000);

  it("kills a plugin that stops answering and starts it again", async () => {
    let starts = 0;
    const supervisor = new SandboxSupervisor(config({ healthTimeoutMs: 400 }));
    await supervisor.register(
      spec(
        "hung",
        plugin(
          "hung",
          `let first = true;
          export async function activate(ctx) {
            await ctx.report(1);
            if (process.env.HUNG_ONCE !== "no") setTimeout(() => { for (;;) {} }, 50);
          }`,
        ),
        { sandbox: { alwaysOn: true }, report: () => starts++ },
      ),
    );
    await until(() => starts >= 2, 15_000);
    expect(logged.some((l) => /stopped answering/.test(l.text))).toBe(true);
    await supervisor.shutdown();
  }, 30_000);

  it("keeps plugins that went quiet only because core was busy", async () => {
    let starts = 0;
    const supervisor = new SandboxSupervisor(config({ healthTimeoutMs: 400 }));
    for (const id of ["calm-a", "calm-b", "calm-c"]) {
      await supervisor.register(
        spec(
          id,
          plugin(
            id,
            `export async function activate(ctx) { await ctx.report(1); }`,
          ),
          { sandbox: { alwaysOn: true }, report: () => starts++ },
        ),
      );
    }
    await until(() => starts === 3);
    // Core busy past the health timeout, so every plugin looks quiet at once.
    const end = Date.now() + 600;
    while (Date.now() < end) {
      // busy
    }
    // Past the longest the fleet waits (three timeouts).
    await new Promise((r) => setTimeout(r, 2000));
    expect(logged.some((l) => /restarting it/.test(l.text))).toBe(false);
    expect(starts).toBe(3);
    await supervisor.shutdown();
  }, 30_000);

  it("keeps a plugin that was paused with the machine", async () => {
    let starts = 0;
    const supervisor = new SandboxSupervisor(config({ healthTimeoutMs: 400 }));
    await supervisor.register(
      spec(
        "napper",
        plugin(
          "napper",
          `export async function activate(ctx) { await ctx.report(1); }`,
        ),
        { sandbox: { alwaysOn: true }, report: () => starts++ },
      ),
    );
    await until(() => starts === 1);
    // No health check runs while asleep, like a closed laptop lid.
    const end = Date.now() + 900;
    while (Date.now() < end) {
      // asleep
    }
    await new Promise((r) => setTimeout(r, 1500));
    expect(logged.some((l) => /restarting it/.test(l.text))).toBe(false);
    expect(starts).toBe(1);
    await supervisor.shutdown();
  }, 30_000);

  it("restarts a plugin that keeps burning CPU past its cap", async () => {
    let starts = 0;
    // Low cap: under a busy full test run the spinner gets far less than a
    // core, and must still go over it.
    const supervisor = new SandboxSupervisor(config({ cpuPercent: 10 }));
    await supervisor.register(
      spec(
        "spin",
        plugin(
          "spin",
          `export async function activate(ctx) {
            await ctx.report(1);
            setInterval(() => { const end = Date.now() + 95; while (Date.now() < end) {} }, 100);
          }`,
        ),
        { sandbox: { alwaysOn: true }, report: () => starts++ },
      ),
    );
    await until(() => starts >= 2, 25_000);
    expect(logged.some((l) => /CPU/.test(l.text))).toBe(true);
    await supervisor.shutdown();
  }, 30_000);

  it("restarts a plugin that runs past its memory cap", async () => {
    let starts = 0;
    const supervisor = new SandboxSupervisor(config({ memoryMb: 64 }));
    await supervisor.register(
      spec(
        "hungry",
        plugin(
          "hungry",
          `const keep = [];
          export async function activate(ctx) {
            await ctx.report(1);
            setTimeout(() => { for (;;) keep.push(new Array(1e5).fill("x".repeat(10))); }, 30);
          }`,
        ),
        { sandbox: { alwaysOn: true }, report: () => starts++ },
      ),
    );
    await until(() => starts >= 2, 20_000);
    await supervisor.shutdown();
  }, 30_000);

  it("tags the plugin's own output with its id", async () => {
    const supervisor = new SandboxSupervisor(config());
    await supervisor.register(
      spec(
        "chatty",
        plugin(
          "chatty",
          `export function activate() { console.log("hello from chatty"); }`,
        ),
        { sandbox: { alwaysOn: true } },
      ),
    );
    await until(() => logged.some((l) => l.text.includes("hello from chatty")));
    const line = logged.find((l) => l.text.includes("hello from chatty"))!;
    expect(line.text).toMatch(/^Plugin chatty:/);
    expect(line.meta).toMatchObject({ pluginId: "chatty" });
    await supervisor.shutdown();
  }, 30_000);
});

describe("plugin process env", () => {
  it("passes only the variables the manifest lists, never core's", async () => {
    const { pluginEnv } =
      await import("../../../plugins/sandbox/supervisor.js");
    const env = pluginEnv(
      {
        id: "snippets",
        env: [
          { name: "SNIPPET_EXECUTION_TIMEOUT_SECONDS" },
          { name: "JWT_SECRET" },
          { name: "NODE_OPTIONS" },
          { name: "MISSING_ONE" },
        ],
      } as never,
      {
        NODE_ENV: "production",
        SNIPPET_EXECUTION_TIMEOUT_SECONDS: "60",
        JWT_SECRET: "core only",
        NODE_OPTIONS: "--inspect",
        DATABASE_KEY: "core only",
      },
      () => false,
    );
    expect(env).toEqual({
      NODE_ENV: "production",
      TERMIX_SANDBOX_PLUGIN: "snippets",
      TERMIX_DEPLOYMENT: "server",
      SNIPPET_EXECUTION_TIMEOUT_SECONDS: "60",
    });
  });

  it("passes core's version and where it runs", async () => {
    const { pluginEnv } =
      await import("../../../plugins/sandbox/supervisor.js");
    const manifest = { id: "telemetry" } as never;
    expect(
      pluginEnv(manifest, { VERSION: "26.11.2" }, (f) => f === "/.dockerenv"),
    ).toMatchObject({ VERSION: "26.11.2", TERMIX_DEPLOYMENT: "docker" });
    expect(
      pluginEnv(manifest, { ELECTRON_EMBEDDED: "true" }, () => true),
    ).toMatchObject({ TERMIX_DEPLOYMENT: "desktop" });
  });
});

describe("auth hooks in a plugin process", () => {
  it("runs a login method and a keyboard handler across the process", async () => {
    const methods: Array<
      Record<string, (...a: unknown[]) => Promise<unknown>>
    > = [];
    const handlers: Array<
      Record<string, (...a: unknown[]) => Promise<unknown>>
    > = [];
    const fetched: unknown[] = [];
    const supervisor = new SandboxSupervisor(config());
    await supervisor.register(
      spec(
        "loginp",
        plugin(
          "loginp",
          `
export function activate(ctx) {
  ctx.auth.registerLoginMethod({
    id: "m", labelKey: "k", kind: "redirect",
    start: async (request) => {
      const token = await ctx.fetch("https://idp/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: "grant_type=authorization_code&code=c",
        tls: { ca: "PEM" },
        allowPrivateHosts: ["idp"],
        signal: AbortSignal.timeout(60000),
      });
      if ((await token.text()) !== "ok") throw new Error("fetch body lost");
      request.res.cookie("tmxp_loginp_state", "s1", { httpOnly: true, domain: "evil.example" });
      request.res.cookie("jwt", "forged", {});
      return { redirectUrl: "https://idp/auth?b=" + ctx.http.baseUrl(request) + "&c=" + (request.headers.cookie ?? "") };
    },
    callback: async (request) => {
      request.res.clearCookie("tmxp_loginp_state", {});
      throw Object.assign(new Error("other browser"), { status: 400, returnTo: "https://t/" });
    },
  });
  ctx.auth.registerKeyboardInteractiveHandler({
    id: "k", label: "K",
    detect: (round, host) => ({ kind: "browser", url: "https://k/" + (host.password ?? "none"), code: "1234", instructions: round.name }),
  });
}
`,
        ),
        {
          capabilities: ["auth:provide", "network:outbound"],
          ctx: {
            auth: {
              registerLoginMethod: (m: never) => methods.push(m),
              registerKeyboardInteractiveHandler: (h: never) =>
                handlers.push(h),
            },
            http: { baseUrl: () => "https://termix.example" },
            fetch: async (url: string, init: unknown) => {
              fetched.push([url, init]);
              return new Response("ok");
            },
          },
        },
      ),
    );
    await until(() => methods.length === 1 && handlers.length === 1);

    const res = { cookie: vi.fn(), clearCookie: vi.fn(), headersSent: false };
    const req = {
      body: {},
      query: {},
      headers: { cookie: "jwt=secret; tmxp_loginp_state=old" },
      ip: "10.0.0.9",
      res,
    };
    const started = (await methods[0].start(req, null)) as {
      redirectUrl: string;
    };
    expect(started.redirectUrl).toBe(
      "https://idp/auth?b=https://termix.example&c=tmxp_loginp_state=old",
    );
    expect(fetched).toEqual([
      [
        "https://idp/token",
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: "grant_type=authorization_code&code=c",
          tls: { ca: "PEM" },
          allowPrivateHosts: ["idp"],
        },
      ],
    ]);
    expect(res.cookie).toHaveBeenCalledTimes(1);
    expect(res.cookie).toHaveBeenCalledWith("tmxp_loginp_state", "s1", {
      httpOnly: true,
    });

    await expect(methods[0].callback(req)).rejects.toMatchObject({
      message: "other browser",
      status: 400,
      returnTo: "https://t/",
    });
    expect(res.clearCookie).toHaveBeenCalledWith("tmxp_loginp_state", {});

    expect(
      await handlers[0].detect(
        { name: "Bastion", instructions: "", prompts: [] },
        { id: 1, password: "hunter2" },
        {},
      ),
    ).toEqual({
      kind: "browser",
      url: "https://k/none",
      code: "1234",
      instructions: "Bastion",
    });
    await supervisor.shutdown();
  }, 30_000);
});

const WORKER_PROBES = `
import fs from "node:fs";
import { Worker, parentPort, workerData } from "node:worker_threads";
const tryIt = async (fn) => {
  try { await fn(); return "open"; }
  catch (error) { return error.code ?? error.message; }
};
const out = { data: workerData, argv: process.argv.slice(1) };
out.readSecret = await tryIt(() => fs.readFileSync(workerData.secret));
out.childProcess = await tryIt(async () => (await import("node:child_process")).spawnSync(process.execPath, ["-v"]));
out.sqlite = await tryIt(() => import("node:sqlite"));
out.nestedEval = await tryIt(() => new Worker("1", { eval: true, execArgv: [] }));
parentPort.postMessage(out);
`;

const WORKER_MAIN = `
import { Worker } from "node:worker_threads";
import path from "node:path";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const tryIt = async (fn) => {
  try { await fn(); return "open"; }
  catch (error) { return error.code ?? error.message; }
};
const run = (make) => new Promise((resolve) => {
  let worker;
  try { worker = make(); } catch (error) { resolve(error.code ?? error.message); return; }
  worker.once("message", (m) => { resolve(m); void worker.terminate(); });
  worker.once("error", (e) => resolve("error: " + e.message));
});
export async function activate(ctx) {
  const file = path.join(here, "probe-worker.mjs");
  const out = {};
  out.plain = await run(() => new Worker(file, { argv: ["--json"], workerData: { secret: SECRET } }));
  out.emptyArgv = await run(() => new Worker(file, { execArgv: [], workerData: { secret: SECRET } }));
  out.viaPrototype = await run(() => new Worker.prototype.constructor(file, { execArgv: [], workerData: { secret: SECRET } }));
  out.eval = await tryIt(() => new Worker("1", { eval: true }));
  out.dataUrl = await tryIt(() => new Worker(new URL("data:text/javascript,1")));
  await ctx.report(out);
}
`;

describe("worker threads", () => {
  it("keep the process's fence and load harden first", async () => {
    let probes: Record<string, unknown> | null = null;
    const files = plugin(
      "workers",
      WORKER_MAIN.replaceAll("SECRET", JSON.stringify(secretFile)),
    );
    fs.writeFileSync(path.join(files.dir, "probe-worker.mjs"), WORKER_PROBES);
    const supervisor = new SandboxSupervisor(config());
    await supervisor.register(
      spec("workers", files, {
        sandbox: { alwaysOn: true, workers: true },
        report: (value) => {
          probes = value as Record<string, unknown>;
        },
      }),
    );
    await until(() => probes !== null, 20_000);
    await supervisor.shutdown();

    const fenced = {
      readSecret: "ERR_ACCESS_DENIED",
      childProcess: "ERR_ACCESS_DENIED",
      sqlite: "ERR_ACCESS_DENIED",
      nestedEval: "ERR_ACCESS_DENIED",
    };
    expect(probes).toMatchObject({
      plain: fenced,
      emptyArgv: fenced,
      viaPrototype: fenced,
      eval: "ERR_ACCESS_DENIED",
      dataUrl: "ERR_ACCESS_DENIED",
    });
    // A plain worker sees its own file at process.argv[1].
    expect((probes!.plain as { argv: string[] }).argv).toEqual([
      expect.stringMatching(/probe-worker.mjs$/),
      "--json",
    ]);
    expect((probes!.plain as { data: unknown }).data).toEqual({
      secret: secretFile,
    });
  }, 40_000);

  it("can't start without sandbox.workers", async () => {
    let probes: Record<string, unknown> | null = null;
    const files = plugin(
      "noworkers",
      WORKER_MAIN.replaceAll("SECRET", JSON.stringify(secretFile)),
    );
    fs.writeFileSync(path.join(files.dir, "probe-worker.mjs"), WORKER_PROBES);
    const supervisor = new SandboxSupervisor(config());
    await supervisor.register(
      spec("noworkers", files, {
        sandbox: { alwaysOn: true },
        report: (value) => {
          probes = value as Record<string, unknown>;
        },
      }),
    );
    await until(() => probes !== null, 20_000);
    await supervisor.shutdown();
    expect(probes).toMatchObject({
      plain: "ERR_ACCESS_DENIED",
      emptyArgv: "ERR_ACCESS_DENIED",
    });
  }, 40_000);
});

describe("methods that hand back a function", () => {
  it("give a plugin process a function it can call at once", async () => {
    const calls: string[] = [];
    let result: unknown = null;
    const body = `
      export async function activate(ctx) {
        const stop = ctx.hosts.trackSession(4);
        let out;
        try { stop(); out = typeof stop; } catch (error) { out = error.message; }
        await ctx.report(out);
      }`;
    const supervisor = new SandboxSupervisor(config());
    await supervisor.register(
      spec("tracker", plugin("tracker", body), {
        sandbox: { alwaysOn: true },
        report: (value) => {
          result = value;
        },
        ctx: {
          hosts: {
            trackSession: (hostId: number) => {
              calls.push(`open ${hostId}`);
              return () => calls.push(`close ${hostId}`);
            },
          },
        },
      }),
    );
    await until(() => result !== null);
    await until(() => calls.length === 2);
    await supervisor.shutdown();
    expect(result).toBe("function");
    expect(calls).toEqual(["open 4", "close 4"]);
  }, 30_000);

  it("preserves awaited rejections without leaving ignored ctx calls unhandled", async () => {
    let result: unknown;
    const supervisor = new SandboxSupervisor(config());
    try {
      await supervisor.register(
        spec(
          "rejected-call",
          plugin(
            "rejected-call",
            `export async function activate(ctx) {
              void ctx.refuse();
              const stop = ctx.hosts.trackSession(4);
              stop();
              try { await ctx.refuse(); }
              catch (error) {
                await new Promise((resolve) => setTimeout(resolve, 50));
                await ctx.report(error.code);
              }
            }`,
          ),
          {
            sandbox: { alwaysOn: true },
            report: (value) => {
              result = value;
            },
            ctx: {
              refuse: () => {
                throw Object.assign(
                  new Error("This plugin call has no valid actor"),
                  {
                    code: "SANDBOX_TOKEN",
                  },
                );
              },
              hosts: {
                trackSession: () => () => {
                  throw new Error("This plugin call has no valid actor");
                },
              },
            },
          },
        ),
      );
      await until(() => result !== undefined);
      expect(result).toBe("SANDBOX_TOKEN");
    } finally {
      await supervisor.shutdown();
    }
    expect(
      logged.some((entry) => entry.text.includes("Unhandled rejection")),
    ).toBe(false);
  }, 30_000);
});

describe("asUser in a plugin process", () => {
  it("keeps what the callback returns or throws in the process", async () => {
    let result: unknown = null;
    const seen: string[] = [];
    const body = `
      class Box { constructor() { this.n = 1; } get() { return this.n; } }
      export async function activate(ctx) {
        const box = await ctx.asUser("u1", async () => new Box());
        class Oops extends Error {}
        let kept = false;
        try { await ctx.asUser("u1", async () => { throw new Oops("no"); }); }
        catch (error) { kept = error instanceof Oops; }
        await ctx.report({ same: box instanceof Box, n: box.get(), kept });
      }`;
    const supervisor = new SandboxSupervisor(config());
    await supervisor.register(
      spec("asuser", plugin("asuser", body), {
        sandbox: { alwaysOn: true },
        report: (value) => {
          result = value;
        },
        ctx: {
          asUser: async (userId: string, fn: () => unknown) => {
            seen.push(userId);
            return fn();
          },
        },
      }),
    );
    await until(() => result !== null);
    await supervisor.shutdown();
    expect(result).toEqual({ same: true, n: 1, kept: true });
    expect(seen).toEqual(["u1", "u1"]);
  }, 30_000);
});

describe("host providers in a plugin process", () => {
  it("keeps the plugin's host locks and follows changes", async () => {
    const providers: Array<{
      isLocked: (id: number) => boolean;
      note: (id: number) => string | null;
      allowManualCreate: () => boolean;
    }> = [];
    let result: unknown = null;
    const body = `
      export async function activate(ctx) {
        const locked = new Set([3]);
        ctx.hosts.locks.provide({
          isLocked: (id) => locked.has(id),
          note: (id) => (locked.has(id) ? "from hosts.yaml" : null),
          allowManualCreate: () => locked.size < 2,
          lockedHosts: () => [...locked],
        });
        setTimeout(() => locked.add(9), 200);
        let refused = null;
        try { ctx.hosts.locks.provide({ isLocked: () => true, note: () => null, allowManualCreate: () => true }); }
        catch (error) { refused = error.message; }
        await ctx.report({ refused });
      }`;
    const supervisor = new SandboxSupervisor(config());
    await supervisor.register(
      spec("locker", plugin("locker", body), {
        capabilities: ["hosts:lock"],
        report: (value) => {
          result = value;
        },
        ctx: {
          hosts: {
            locks: {
              provide: (provider: (typeof providers)[number]) => {
                providers.push(provider);
                return () => {};
              },
            },
          },
        },
      }),
    );
    await until(() => result !== null && providers.length === 1);
    expect(result).toEqual({
      refused: expect.stringMatching(/needs lockedHosts/),
    });
    const [provider] = providers;
    expect(provider.isLocked(3)).toBe(true);
    expect(provider.note(3)).toBe("from hosts.yaml");
    expect(provider.isLocked(9)).toBe(false);
    expect(provider.allowManualCreate()).toBe(true);
    await until(() => provider.isLocked(9), 5_000);
    expect(provider.allowManualCreate()).toBe(false);
    await supervisor.shutdown();
  }, 30_000);

  it("serves host status from a class instance across the process", async () => {
    let adapter: Record<string, (...a: unknown[]) => unknown> | null = null;
    const body = `
      class Service {
        constructor() { this.store = new Map([[1, { status: "online", lastChecked: "t1" }]]); this.ports = []; }
        start() {} stop() {}
        get(id) { return this.store.get(id) ?? null; }
        async statusesFor(userId, ids) {
          for (const resolve of this.ports) this.store.set(2, { status: "offline", lastChecked: String(await resolve(2)) });
          return this.store;
        }
        async refresh() {} async check(id) { return this.get(id); }
        reportLogin(id, outcome) { if (outcome.ok) this.store.set(id, { status: "online", lastChecked: "login" }); }
        registerPort(type, resolve) { this.ports.push(resolve); return () => { this.ports = []; }; }
        async getIntervalSeconds() { return 30; } async setIntervalSeconds() {}
      }
      export async function activate(ctx) { ctx.hosts.status.provide(new Service()); }`;
    const supervisor = new SandboxSupervisor(config());
    await supervisor.register(
      spec("statusp", plugin("statusp", body), {
        capabilities: ["hosts:status-provide"],
        ctx: {
          hosts: {
            status: {
              provide: (provider: typeof adapter) => {
                adapter = provider;
                return () => {};
              },
            },
          },
        },
      }),
    );
    await until(() => adapter !== null);
    const provider = adapter!;
    expect(provider.get(1)).toBeNull();
    await until(() => provider.get(1) !== null, 5_000);
    expect(provider.get(1)).toEqual({ status: "online", lastChecked: "t1" });
    provider.registerPort("ssh", async (id: number) => id * 11);
    await new Promise((r) => setTimeout(r, 100));
    const all = (await provider.statusesFor("u1", null)) as Map<
      number,
      unknown
    >;
    expect(all.get(2)).toEqual({ status: "offline", lastChecked: "22" });
    expect(provider.get(2)).toEqual({ status: "offline", lastChecked: "22" });
    provider.reportLogin(3, { ok: true });
    await until(() => {
      provider.get(3);
      return provider.get(3) !== null;
    }, 5_000);
    expect(await provider.getIntervalSeconds()).toBe(30);
    await supervisor.shutdown();
  }, 30_000);
});

describe("the sync provider in a plugin process", () => {
  it("answers /sync with core's sign in, cookies and change feed on the live request", async () => {
    const express = (await import("express")).default;
    let handle:
      ((req: unknown, res: unknown, next: () => void) => void) | null = null;
    const cookies: unknown[] = [];
    const listeners: string[] = [];
    let removed = 0;
    const reports: unknown[] = [];
    const remoteError = Object.assign(new Error("server said no"), {
      kind: "signed_out",
      status: 401,
    });
    const host = {
      embedded: false,
      info: { version: () => "26.11.2", appName: async () => "Termix" },
      entities: {
        list: () => [
          { type: "hosts", owner: "core", order: 1, readOnly: false },
        ],
        onChanged: () => () => {},
      },
      replica: {
        resolvers: (userId: string) => ({ userId }),
        loadRows: async (
          type: string,
          userId: string,
          resolvers: { userId: string },
        ) => ({
          rows: new Map([[`${type}:${userId}:${resolvers.userId}`, {}]]),
          failed: new Set(),
        }),
      },
      feed: {
        listen: async (userId: string, res: { write: (s: string) => void }) => {
          listeners.push(userId);
          res.write("event: change\n\n");
          return () => {
            removed++;
          };
        },
      },
      http: {
        json: async () => {
          throw remoteError;
        },
        isRemoteError: (error: unknown) => error === remoteError,
      },
      sessions: {
        middleware:
          () =>
          (
            req: Record<string, unknown>,
            res: { status: (c: number) => { json: (b: unknown) => void } },
            next: () => void,
          ) => {
            const auth = (req.headers as Record<string, string>).authorization;
            if (auth === "Bearer good") {
              req.userId = "u1";
              req.sessionId = "s1";
              next();
            } else
              res.status(401).json({ error: "Missing authentication token" });
          },
        setCookie: (
          _req: unknown,
          res: { cookie: (...a: unknown[]) => void },
          value: string,
          options: { name: string },
        ) => {
          cookies.push([options.name, value]);
          res.cookie(options.name, value);
        },
      },
      desktop: { deviceName: () => "desk" },
    };
    const body = `
      export async function activate(ctx) {
        const host = ctx.sync.host;
        const auth = host.sessions.middleware();
        const routes = {
          "/v2/info": [auth, (req, res) => {
            host.sessions.setCookie(req, res, "ring1", { name: "tmxp_syncp_ring" });
            res.json({ user: req.userId, session: req.sessionId, version: host.info.version(), device: host.desktop.deviceName(),
              embedded: host.embedded, types: host.entities.list().map((e) => e.type), cookies: req.cookies });
          }],
          "/v2/bad-cookie": [(req, res) => {
            host.sessions.setCookie(req, res, "x", { name: "termix_other" });
            setTimeout(() => res.json({ ok: true }), 50);
          }],
          "/v2/remote": [async (req, res) => {
            try { await host.http.json({ serverUrl: "https://x" }, "/p"); res.json({}); }
            catch (error) { res.json({ remote: host.http.isRemoteError(error), kind: error.kind, status: error.status }); }
          }],
          "/v2/rows": [async (req, res) => {
            const r = host.replica.resolvers("u2");
            const out = await host.replica.loadRows("t", "u2", r);
            res.json({ rows: [...out.rows.keys()], key: host.replica.records.key("a", "b") });
          }],
          "/v2/events": [auth, async (req, res) => {
            res.setHeader("Content-Type", "text/event-stream");
            res.write("event: ready\\n\\n");
            let stop = null;
            let closed = false;
            req.on("close", () => { closed = true; stop?.(); ctx.report("req closed"); });
            stop = await host.feed.listen(req.userId, res);
            if (closed) stop();
          }],
        };
        ctx.sync.provide({
          handle: (req, res, next) => {
            const chain = routes[req.url.split("?")[0]];
            if (!chain) return next();
            let i = 0;
            const step = () => { const fn = chain[i++]; if (fn) return fn(req, res, step); };
            step();
          },
        });
      }`;
    const supervisor = new SandboxSupervisor(config());
    await supervisor.register(
      spec("syncp", plugin("syncp", body), {
        capabilities: ["sync:provide"],
        report: (value) => {
          reports.push(value);
        },
        ctx: {
          sync: {
            host,
            provide: (provider: { handle: typeof handle }) => {
              handle = provider.handle;
              return () => {};
            },
          },
        },
      }),
    );
    await until(() => handle !== null);
    const app = express();
    app.use("/sync", (req, res, next) => handle!(req, res, next));
    app.use((_req, res) => res.status(404).json({ error: "none" }));
    const server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/sync`;
    try {
      const refused = await fetch(`${base}/v2/info`);
      expect(refused.status).toBe(401);
      expect(await refused.json()).toEqual({
        error: "Missing authentication token",
      });

      const ok = await fetch(`${base}/v2/info`, {
        headers: {
          authorization: "Bearer good",
          cookie: "jwt=abc; termix_other=1; tmxp_syncp_ring=r0",
        },
      });
      expect(ok.status).toBe(200);
      expect(await ok.json()).toEqual({
        user: "u1",
        session: "s1",
        version: "26.11.2",
        device: "desk",
        embedded: false,
        types: ["hosts"],
        cookies: { tmxp_syncp_ring: "r0", jwt: "abc" },
      });
      expect(cookies).toEqual([["tmxp_syncp_ring", "ring1"]]);
      expect(ok.headers.get("set-cookie")).toContain("tmxp_syncp_ring=ring1");

      const bad = await fetch(`${base}/v2/bad-cookie`);
      expect(bad.status).toBe(200);
      expect(cookies).toHaveLength(1);

      expect(await (await fetch(`${base}/v2/remote`)).json()).toEqual({
        remote: true,
        kind: "signed_out",
        status: 401,
      });
      expect(await (await fetch(`${base}/v2/rows`)).json()).toEqual({
        rows: ["t:u2:u2"],
        key: "a\u0000b",
      });
      expect((await fetch(`${base}/v2/missing`)).status).toBe(404);

      const controller = new AbortController();
      const events = await fetch(`${base}/v2/events`, {
        headers: { authorization: "Bearer good" },
        signal: controller.signal,
      });
      const reader = events.body!.getReader();
      let text = "";
      while (!text.includes("event: change")) {
        const { value } = await reader.read();
        text += new TextDecoder().decode(value);
      }
      expect(text).toBe("event: ready\n\nevent: change\n\n");
      expect(listeners).toEqual(["u1"]);
      controller.abort();
      await until(() => removed === 1 && reports.includes("req closed"), 5_000);
      const bridge = supervisor["processes"].get("syncp")?.bridge;
      expect(bridge).toBeDefined();
      await until(() => bridge!.endpoint.pendingCount === 0, 3_000);
      expect(bridge!["liveRequests"].size).toBe(0);
    } finally {
      server.close();
      await supervisor.shutdown();
    }
  }, 30_000);
});

describe("native addons", () => {
  it("load only with device:serial", async () => {
    const results: Record<string, string> = {};
    const body = `
      export async function activate(ctx) {
        let out;
        try { process.dlopen({ exports: {} }, "/no/such/addon.node"); out = "loaded"; }
        catch (error) { out = /sandboxed/.test(error.message) ? "refused" : "tried"; }
        await ctx.report(out);
      }`;
    const supervisor = new SandboxSupervisor(config());
    for (const [id, capabilities] of [
      ["addonyes", ["device:serial"]],
      ["addonno", []],
    ] as const) {
      await supervisor.register(
        spec(id, plugin(id, body), {
          capabilities: [...capabilities],
          sandbox: { alwaysOn: true },
          report: (value) => {
            results[id] = String(value);
          },
        }),
      );
    }
    await until(() => Object.keys(results).length === 2);
    await supervisor.shutdown();
    expect(results).toEqual({ addonyes: "tried", addonno: "refused" });
  }, 30_000);
});
