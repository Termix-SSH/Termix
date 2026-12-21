import { afterEach, describe, expect, it, vi } from "vitest";
import express from "express";
import {
  createMockCtx,
  createTestDb,
  type TestDb,
} from "../../../plugins/sdk/testing.js";
import { activate } from "../../../features/host-metrics/activate.js";
import type { MetricsViewersV1 } from "../../../features/host-metrics/activate.js";
import { hostImportNormalizer } from "../../../features/host-metrics/host-import.js";
import { MetricsPoller } from "../../../features/host-metrics/poller.js";
import { manifest, pluginDir, startServer, type TestServer } from "./server";

let db: TestDb | null = null;
let server: TestServer | null = null;

afterEach(async () => {
  db?.close();
  db = null;
  await server?.close();
  server = null;
});

describe("host-metrics activate", () => {
  it.each(["db:own", "network:serve"])(
    "fails closed without %s",
    async (missing) => {
      db = await createTestDb(pluginDir);
      const mock = createMockCtx({
        pluginId: manifest.id,
        manifest,
        sandbox: true,
        capabilities: manifest.capabilities.filter((cap) => cap !== missing),
        db: db.database,
        router: () => express.Router(),
      });
      await expect(activate(mock.ctx)).rejects.toMatchObject({
        name: "PluginCapabilityError",
        capability: missing,
      });
    },
  );

  it("syncs layouts per host and templates to linked desktops", async () => {
    server = await startServer();
    const layouts = server.mock.syncEntities.find(
      (e) => e.type === "hostMetricsLayouts",
    );
    expect(layouts?.order).toBeGreaterThan(50);
    expect(layouts?.matchOn).toEqual(["hostId"]);
    expect(layouts?.references).toEqual([
      { field: "hostId", syncField: "hostSyncId", entityType: "hosts" },
    ]);
    await expect(
      layouts!.deserialize!({ hostId: null }, async () => null),
    ).rejects.toThrow();
    expect(
      server.mock.syncEntities.some((e) => e.type === "hostMetricsTemplates"),
    ).toBe(true);
  });

  it("offers viewers as a service that runs as the caller", async () => {
    server = await startServer();
    const viewers = server.mock.services.get(
      "host-metrics.viewers",
    ) as MetricsViewersV1;

    const registered = await server.mock.ctx.asUser("user-1", () =>
      viewers.register(7),
    );
    expect(registered).toEqual({ viewerSessionId: expect.any(String) });
    const id = (registered as { viewerSessionId: string }).viewerSessionId;

    expect(
      await server.mock.ctx.asUser("user-1", async () => viewers.heartbeat(id)),
    ).toBe(true);
    expect(
      await server.mock.ctx.asUser("user-2", async () => viewers.heartbeat(id)),
    ).toBe(false);

    expect(
      await server.mock.ctx.asUser("user-1", () => viewers.register(99)),
    ).toEqual({ skipped: true, reason: "host_not_found" });
  });

  it("stops every timer when the plugin is disabled", async () => {
    server = await startServer();
    const jobs = server.mock.scheduled;
    expect(jobs.length).toBeGreaterThan(0);
    for (const dispose of server.mock.disposals) await dispose();
    expect(jobs.every((job) => job.stopped)).toBe(true);
  });

  it("registers its host import normalizer", async () => {
    server = await startServer();
    expect(
      await server.mock.ctx.registry.consume(
        "host-metrics.hostImportNormalizer",
      ),
    ).toBe(hostImportNormalizer);
  });
});

describe("hostImportNormalizer", () => {
  it("reads this plugin's settings from a Termix export", () => {
    expect(
      hostImportNormalizer({
        pluginSettings: {
          "host-metrics": { metricsEnabled: false, enabledWidgets: ["cpu"] },
        },
      }),
    ).toMatchObject({ metricsEnabled: false, enabledWidgets: ["cpu"] });
  });

  it("reads the metrics half of an export from before 2.9.0", () => {
    expect(
      hostImportNormalizer({
        statsConfig: {
          statusCheckEnabled: false,
          metricsEnabled: true,
          metricsInterval: 45,
          useGlobalMetricsInterval: false,
          excludedMounts: ["/snap"],
        },
      }),
    ).toMatchObject({
      metricsEnabled: true,
      metricsInterval: 45,
      excludedMounts: ["/snap"],
    });
  });

  it("ignores the old interval while the global one was in use", () => {
    expect(
      hostImportNormalizer({ statsConfig: { metricsInterval: 45 } }),
    ).toMatchObject({ metricsInterval: null });
  });

  it("writes nothing for a row without metrics settings", () => {
    expect(hostImportNormalizer({ name: "x" })).toBeNull();
  });

  it("retimes once after a burst of interval writes", async () => {
    server = await startServer();
    const retime = vi
      .spyOn(MetricsPoller.prototype, "retimeAll")
      .mockResolvedValue();
    vi.useFakeTimers();
    try {
      for (let hostId = 1; hostId <= 20; hostId++) {
        await server.mock.ctx.settings.setHost(hostId, "metricsInterval", 30);
      }
      expect(retime).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1500);
      expect(retime).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
      retime.mockRestore();
    }
  });
});
