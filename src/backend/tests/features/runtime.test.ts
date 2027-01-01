/**
 * Starting a built-in feature: migrations first, then start; a feature that
 * throws leaves nothing registered behind and its error reaches the loader.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  migrate: vi.fn(async (): Promise<string[]> => []),
  dataMoves: vi.fn(async () => undefined),
  start: vi.fn(),
  stop: vi.fn(),
  audit: vi.fn(async (_row: { success: boolean }) => undefined),
}));
vi.mock("../../audit/audit-logger.js", async (importActual) => ({
  ...(await importActual<typeof import("../../audit/audit-logger.js")>()),
  logAudit: state.audit,
}));

vi.mock("../../database/db/connection.js", () => ({ getDb: vi.fn() }));
vi.mock("../../database/db/dialect.js", async (importActual) => ({
  ...(await importActual<typeof import("../../database/db/dialect.js")>()),
  resolveDatabaseDialect: () => "sqlite",
}));
vi.mock("../../plugins/data.js", () => ({
  migrateFromSource: state.migrate,
  registerTable: () => ({}),
}));
vi.mock("../../upgrade/plugin-data-moves.js", () => ({
  runPluginDataMoves: state.dataMoves,
}));
vi.mock("../../plugins/permissions.js", async (importActual) => ({
  ...(await importActual<typeof import("../../plugins/permissions.js")>()),
  hasCapability: async () => true,
}));
vi.mock("../../features/list.js", () => ({
  isBuiltInFeatureId: (id: string) => id === "sample",
  getBuiltInFeature: (id: string) =>
    id === "sample"
      ? {
          manifest: { id },
          migrations: {
            sqlite: [
              { id: "0001_init", sql: 'CREATE TABLE "p_sample_x" (id text);' },
            ],
            postgres: [],
            mysql: [],
          },
        }
      : undefined,
}));
vi.mock("../../features/modules.js", () => ({
  FEATURE_MODULES: {
    sample: async () => ({ start: state.start, stop: state.stop }),
  },
}));

import { startBuiltInFeature } from "../../features/runtime.js";
import type { FeatureContext } from "../../features/types.js";
import { hasConnectPolicies } from "../../hosts/connect-policy.js";
import { getSecretResolver } from "../../hosts/connect/secret-resolver-registry.js";
import { hasHostLocks } from "../../hosts/locks.js";
import { runAsActor } from "../../plugins/actor.js";
import { readViewGrant } from "../../plugins/web-view-grants.js";
import { disposePluginHandle } from "../../plugins/ctx.js";
import { pluginEvents } from "../../plugins/events.js";
import { getPluginRouter } from "../../plugins/http.js";
import type { PluginManifest } from "../../plugins/manifest.js";
import { activeNotifyHub } from "../../plugins/notify-hub.js";
import { has as registryHas } from "../../plugins/registry.js";
import { listProviderNames } from "../../plugins/service-registry.js";
import { hasEntity } from "../../plugins/sync-registry.js";
import { listWsRoutes } from "../../plugins/ws.js";

const manifest = { id: "sample", name: "Sample" } as PluginManifest;

beforeEach(() => {
  state.migrate.mockReset().mockResolvedValue([]);
  state.dataMoves.mockReset();
  state.start.mockReset();
  state.stop.mockReset();
  state.audit.mockClear();
});

describe("startBuiltInFeature", () => {
  it("runs the feature's migrations for the dialect, then starts it", async () => {
    const order: string[] = [];
    state.migrate.mockImplementation(async () => {
      order.push("migrate");
      return ["0001_init"];
    });
    state.dataMoves.mockImplementation(async () => void order.push("moves"));
    state.start.mockImplementation(() => void order.push("start"));

    const handle = await startBuiltInFeature(manifest);

    expect(order).toEqual(["migrate", "moves", "start"]);
    expect(state.migrate).toHaveBeenCalledWith(
      "sample",
      [expect.objectContaining({ id: "0001_init" })],
      { dialect: "sqlite" },
    );
    await handle.module.deactivate?.();
    expect(state.stop).toHaveBeenCalledTimes(1);
  });

  it("skips data moves when nothing was applied", async () => {
    await startBuiltInFeature(manifest);
    expect(state.dataMoves).not.toHaveBeenCalled();
  });

  it("disposes what start registered when start throws", async () => {
    const disposed = vi.fn();
    state.start.mockImplementation(
      (ctx: { disposables: { add: (fn: () => void) => void } }) => {
        ctx.disposables.add(disposed);
        throw new Error("broken");
      },
    );

    await expect(startBuiltInFeature(manifest)).rejects.toThrow("broken");
    expect(disposed).toHaveBeenCalledTimes(1);
    expect(state.stop).not.toHaveBeenCalled();
  });

  it("never starts a feature whose migrations fail", async () => {
    state.migrate.mockRejectedValue(new Error("checksum"));
    await expect(startBuiltInFeature(manifest)).rejects.toThrow("checksum");
    expect(state.start).not.toHaveBeenCalled();
  });

  it("refuses an id that is not built in", async () => {
    await expect(
      startBuiltInFeature({ id: "other" } as PluginManifest),
    ).rejects.toThrow(/No built-in feature/);
  });
});

describe("turning a feature off and on", () => {
  const full = {
    id: "sample",
    name: "Sample",
    version: "1.0.0",
    capabilities: ["notify:hub"],
    permissions: [],
    provides: [{ service: "sample.things", version: "1.0.0" }],
  } as unknown as PluginManifest;
  const ticks = vi.fn();
  const heard = vi.fn();

  const startEverything = (ctx: FeatureContext) => {
    ctx.http.router().get("/things", (_req, res) => void res.json([]));
    ctx.ws.route("/live", () => undefined);
    ctx.schedule.every(1000, ticks);
    ctx.schedule.after(1500, ticks);
    ctx.events.on("host.updated", heard);
    ctx.services.provide("sample.things", { list: () => [] });
    ctx.registry.provide("sample.key", {});
    ctx.credentials.registerSecretResolver("sample", async () => "value");
    ctx.notify.serve({} as never);
    ctx.sync.registerEntity({
      type: "sample.thing",
      load: async () => [],
      write: async () => undefined,
      erase: async () => undefined,
      readOnly: true,
    } as never);
    ctx.sync.provide({} as never);
    ctx.hosts.locks.provide({ isLocked: () => false } as never);
    ctx.hosts.connectPolicy.provide({} as never);
    ctx.hosts.activity.provide({} as never);
    ctx.hosts.status.registerPort("sample", () => 22);
  };

  const registered = async () => ({
    routes: getPluginRouter("sample") !== undefined,
    sockets: listWsRoutes().some((route) => route.pluginId === "sample"),
    services: listProviderNames("sample.things").length > 0,
    registry: registryHas("sample.key"),
    secrets: getSecretResolver("sample") !== undefined,
    alerts: (await activeNotifyHub()) !== null,
    sync: hasEntity("sample.thing"),
    locks: hasHostLocks(),
    policies: hasConnectPolicies(),
  });
  const all = (value: boolean) => ({
    routes: value,
    sockets: value,
    services: value,
    registry: value,
    secrets: value,
    alerts: value,
    sync: value,
    locks: value,
    policies: value,
  });

  it("stops its timers, sockets and routes, and brings them back", async () => {
    vi.useFakeTimers();
    try {
      state.start.mockImplementation(startEverything);
      for (let round = 0; round < 2; round += 1) {
        ticks.mockReset();
        heard.mockReset();
        const handle = await startBuiltInFeature(full);
        expect(await registered()).toEqual(all(true));
        await vi.advanceTimersByTimeAsync(2100);
        expect(ticks).toHaveBeenCalledTimes(3);
        await pluginEvents.emit("host.updated", {} as never);
        expect(heard).toHaveBeenCalledTimes(1);

        await disposePluginHandle(handle, "sample");
        expect(await registered()).toEqual(all(false));
        await vi.advanceTimersByTimeAsync(10_000);
        await pluginEvents.emit("host.updated", {} as never);
        expect(ticks).toHaveBeenCalledTimes(3);
        expect(heard).toHaveBeenCalledTimes(1);
        expect(state.stop).toHaveBeenCalledTimes(round + 1);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("writes down each secret looked up, and never the value", async () => {
    state.start.mockImplementation((ctx: FeatureContext) => {
      ctx.credentials.registerSecretResolver("sample", async (_user, ref) => {
        if (ref === "gone") throw new Error("not found");
        return "hunter2";
      });
    });
    const handle = await startBuiltInFeature(full);
    const resolver = getSecretResolver("sample")!;
    expect(await resolver.resolve("user-1", "here")).toBe("hunter2");
    await expect(resolver.resolve("user-1", "gone")).rejects.toThrow(
      "not found",
    );
    await disposePluginHandle(handle, "sample");

    const rows = state.audit.mock.calls.map(([row]) => row);
    expect(rows.map((row) => row.success)).toEqual([true, false]);
    expect(JSON.stringify(rows)).not.toContain("hunter2");
  });

  it("lets its page show an address only to the person who asked", async () => {
    let ctx!: FeatureContext;
    state.start.mockImplementation((given: FeatureContext) => {
      ctx = given;
    });
    const handle = await startBuiltInFeature(full);
    const { grant } = await runAsActor("user-1", "request", () =>
      ctx.desktop.grantView({ url: "https://example.test/" }),
    );
    expect(readViewGrant("sample", grant, "user-1")?.url).toBe(
      "https://example.test/",
    );
    expect(readViewGrant("sample", grant, "user-2")).toBeNull();
    await expect(
      ctx.desktop.grantView({ url: "https://example.test/" }),
    ).rejects.toThrow(/person's request/);
    await disposePluginHandle(handle, "sample");
  });

  it("refuses a service its manifest does not list", async () => {
    state.start.mockImplementation((ctx: FeatureContext) => {
      ctx.services.provide("other.things", {});
    });
    await expect(startBuiltInFeature(full)).rejects.toThrow(
      /its manifest does not list it/,
    );
  });

  it("logs a failing timer and keeps it running", async () => {
    vi.useFakeTimers();
    try {
      ticks.mockReset().mockRejectedValue(new Error("boom"));
      state.start.mockImplementation((ctx: FeatureContext) => {
        ctx.log.debug("starting");
        ctx.log.warn("careful");
        ctx.schedule.every(1000, ticks);
      });
      const handle = await startBuiltInFeature(full);
      await vi.advanceTimersByTimeAsync(3100);
      expect(ticks).toHaveBeenCalledTimes(3);
      await disposePluginHandle(handle, "sample");
    } finally {
      vi.useRealTimers();
    }
  });
});
