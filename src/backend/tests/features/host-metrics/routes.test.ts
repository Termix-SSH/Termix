import { afterEach, describe, expect, it } from "vitest";
import { startServer, type TestServer } from "./server";
import { featureDbOf } from "../../fixtures/feature-context.js";

let server: TestServer | null = null;

afterEach(async () => {
  await server?.close();
  server = null;
});

const ROUTES: Array<[string, string, unknown?]> = [
  ["GET", "/defaults"],
  ["GET", "/metrics/summary"],
  ["GET", "/updates/summary"],
  ["GET", "/metrics/7"],
  ["POST", "/metrics/start/7"],
  ["POST", "/metrics/stop/7", {}],
  ["POST", "/metrics/connect-totp", { sessionId: "x", totpCode: "1" }],
  ["POST", "/metrics/heartbeat", { viewerSessionId: "x" }],
  ["POST", "/metrics/register-viewer", { hostId: 7 }],
  ["POST", "/metrics/unregister-viewer", { hostId: 7, viewerSessionId: "x" }],
  ["GET", "/metrics/history/7"],
  ["GET", "/host-metrics/preferences/7"],
  ["POST", "/host-metrics/preferences/7", { slots: [], columns: 3 }],
  ["GET", "/export"],
  ["POST", "/import", { data: {} }],
  ["GET", "/host-metrics/platform/7"],
  ["POST", "/host-metrics/managers/health/7/config", { checks: [] }],
];

describe("permissions", () => {
  it.each(ROUTES)(
    "%s %s answers 403 without host-metrics.use",
    async (method, path, body) => {
      server = await startServer({ permissions: [] });
      const response = await server.request(method, path, { body });
      expect(response.status).toBe(403);
    },
  );
});

describe("metrics", () => {
  it("answers null until a sample exists", async () => {
    server = await startServer();
    const response = await server.request("GET", "/metrics/7");
    expect(response.status).toBe(200);
    expect(response.body).toBeNull();
  });

  it("lists no summary before any host was sampled", async () => {
    server = await startServer();
    const response = await server.request("GET", "/metrics/summary");
    expect(response.status).toBe(200);
    expect(response.body).toEqual([]);
  });

  it("refuses a host the user cannot see", async () => {
    server = await startServer();
    const response = await server.request("GET", "/metrics/99");
    expect(response.status).toBe(403);
  });

  it("rejects a bad host id", async () => {
    server = await startServer();
    expect((await server.request("GET", "/metrics/abc")).status).toBe(400);
  });
});

describe("updates", () => {
  it("lists the last check of hosts the caller can reach", async () => {
    server = await startServer();
    const status = {
      pending: 3,
      security: 1,
      rebootNeeded: true,
      checkedAt: "2026-12-23T10:00:00.000Z",
    };
    await server.mock.ctx.kv.set("updates", { 7: status, 99: status });
    const response = await server.request("GET", "/updates/summary");
    expect(response.status).toBe(200);
    expect(response.body).toEqual([{ hostId: 7, ...status }]);
  });
});

describe("viewers", () => {
  it("registers, heartbeats and unregisters a viewer", async () => {
    server = await startServer();
    const registered = await server.request(
      "POST",
      "/metrics/register-viewer",
      {
        body: { hostId: 7 },
      },
    );
    expect(registered.status).toBe(200);
    const viewerSessionId = registered.body.viewerSessionId as string;
    expect(viewerSessionId).toMatch(/^viewer-/);

    expect(
      (
        await server.request("POST", "/metrics/heartbeat", {
          body: { viewerSessionId },
        })
      ).status,
    ).toBe(200);
    // Another user cannot keep or drop someone else's viewer.
    expect(
      (
        await server.request("POST", "/metrics/heartbeat", {
          user: "user-2",
          body: { viewerSessionId },
        })
      ).status,
    ).toBe(404);

    await server.request("POST", "/metrics/unregister-viewer", {
      body: { hostId: 7, viewerSessionId },
    });
    expect(
      (
        await server.request("POST", "/metrics/heartbeat", {
          body: { viewerSessionId },
        })
      ).status,
    ).toBe(404);
  });

  it("skips a host with metrics turned off", async () => {
    server = await startServer();
    await server.mock.ctx.settings.setHost(7, "metricsEnabled", false);
    const response = await server.request("POST", "/metrics/register-viewer", {
      body: { hostId: 7 },
    });
    expect(response.body).toEqual({
      success: true,
      skipped: true,
      reason: "metrics_disabled",
    });
  });

  it("skips a host it cannot find", async () => {
    server = await startServer();
    const response = await server.request("POST", "/metrics/register-viewer", {
      body: { hostId: 99 },
    });
    expect(response.body.reason).toBe("host_not_found");
  });
});

describe("history", () => {
  it("returns stored samples in the range", async () => {
    server = await startServer();
    const now = new Date();
    const ts = now.toISOString().slice(0, 19).replace("T", " ");
    server.db.sqlite
      .prepare(
        "INSERT INTO p_host_metrics_host_metrics_history (host_id, ts, cpu_percent) VALUES (?, ?, ?)",
      )
      .run(7, ts, 42);

    const response = await server.request("GET", "/metrics/history/7?range=1h");
    expect(response.status).toBe(200);
    expect(response.body.rows).toEqual([
      expect.objectContaining({ ts, cpu_percent: 42 }),
    ]);
  });

  it("rejects an unknown range", async () => {
    server = await startServer();
    const response = await server.request("GET", "/metrics/history/7?range=2y");
    expect(response.status).toBe(400);
  });
});

describe("layout preferences", () => {
  it("defaults from the host's enabled widgets", async () => {
    server = await startServer();
    await server.mock.ctx.settings.setHost(7, "enabledWidgets", ["cpu"]);
    const response = await server.request("GET", "/host-metrics/preferences/7");
    expect(response.body.layout.slots.map((s: { id: string }) => s.id)).toEqual(
      ["cpu"],
    );
  });

  it("saves a layout and keeps the owner's enabled widgets in step", async () => {
    server = await startServer();
    const layout = {
      columns: 2,
      slots: [
        { id: "memory", order: 0, colSpan: 1, height: null },
        { id: "service_manager", order: 1, colSpan: 2, height: null },
      ],
    };
    expect(
      (
        await server.request("POST", "/host-metrics/preferences/7", {
          body: layout,
        })
      ).status,
    ).toBe(200);

    const read = await server.request("GET", "/host-metrics/preferences/7");
    expect(read.body.layout).toEqual(layout);
    expect(await server.mock.ctx.settings.getHost(7, "enabledWidgets")).toEqual(
      ["memory"],
    );
  });

  it("roundtrips pixel width with legacy spans, heights and order unchanged", async () => {
    server = await startServer();
    const layout = {
      columns: 3,
      slots: [
        { id: "cpu", order: 0, colSpan: 1, height: null, width: 573 },
        { id: "service_manager", order: 1, colSpan: 2, height: 723 },
      ],
    };
    expect(
      (
        await server.request("POST", "/host-metrics/preferences/7", {
          body: layout,
        })
      ).status,
    ).toBe(200);
    expect(
      (await server.request("GET", "/host-metrics/preferences/7")).body.layout,
    ).toEqual(layout);
  });

  it.each([
    [573.4, 573],
    [1, 280],
    [-1, 280],
    [0, 280],
    [100000, 8192],
    [null, undefined],
    ["573", undefined],
    [true, undefined],
    [{}, undefined],
  ])("sanitizes optional width %j to %j", async (width, expected) => {
    server = await startServer();
    const slot = { id: "cpu", order: 0, colSpan: 1, height: null };
    await server.request("POST", "/host-metrics/preferences/7", {
      body: { columns: 3, slots: [{ ...slot, width }] },
    });
    const read = (await server.request("GET", "/host-metrics/preferences/7"))
      .body.layout.slots[0];
    expect(read).toEqual(
      expected === undefined ? slot : { ...slot, width: expected },
    );
  });

  it("drops nonfinite numeric widths from stored preferences on read", async () => {
    server = await startServer();
    const raw =
      '{"columns":3,"slots":[{"id":"cpu","order":0,"colSpan":1,"height":null,"width":1e999}]}';
    server.db.sqlite
      .prepare(
        "INSERT INTO p_host_metrics_host_metrics_preferences (user_id, host_id, layout) VALUES (?, ?, ?)",
      )
      .run("user-1", 7, raw);
    const read = (await server.request("GET", "/host-metrics/preferences/7"))
      .body.layout.slots[0];
    expect(read).not.toHaveProperty("width");
  });

  it("roundtrips supported card settings, drops invalid fields and restores enabled widgets on discard", async () => {
    server = await startServer();
    const entry = {
      columns: 3,
      slots: [
        {
          id: "cpu",
          order: 0,
          colSpan: 1,
          height: null,
          settings: { showCores: false, chartSize: "large" },
        },
        { id: "memory", order: 1, colSpan: 1, height: null },
      ],
    };
    const post = (body: unknown) =>
      server!.request("POST", "/host-metrics/preferences/7", { body });
    await post(entry);
    expect(
      (await server.request("GET", "/host-metrics/preferences/7")).body.layout,
    ).toEqual(entry);
    await post({
      columns: 2,
      slots: [
        {
          id: "disk",
          order: 0,
          colSpan: 1,
          height: null,
          settings: {
            chartSize: "giant",
            showCores: false,
            showDetails: "false",
            unknown: true,
          },
        },
      ],
    });
    expect(
      (await server.request("GET", "/host-metrics/preferences/7")).body.layout
        .slots[0],
    ).not.toHaveProperty("settings");
    expect(await server.mock.ctx.settings.getHost(7, "enabledWidgets")).toEqual(
      ["disk"],
    );
    await post(entry);
    expect(await server.mock.ctx.settings.getHost(7, "enabledWidgets")).toEqual(
      ["cpu", "memory"],
    );
    expect(
      (await server.request("GET", "/host-metrics/preferences/7")).body.layout,
    ).toEqual(entry);
  });

  it("rejects a malformed layout", async () => {
    server = await startServer();
    const response = await server.request(
      "POST",
      "/host-metrics/preferences/7",
      { body: { columns: 2 } },
    );
    expect(response.status).toBe(400);
  });
});

describe("health checks", () => {
  it("saves a user's checks for a host", async () => {
    server = await startServer();
    const checks = [
      { id: "web", name: "Web", type: "tcp", target: "x", port: 80 },
    ];
    const response = await server.request(
      "POST",
      "/host-metrics/managers/health/7/config",
      { body: { checks, intervalSeconds: 120 } },
    );
    expect(response.status).toBe(200);
    expect(
      server.db.sqlite
        .prepare(
          "SELECT user_id, checks, interval_seconds FROM p_host_metrics_host_health_checks",
        )
        .all(),
    ).toEqual([
      {
        user_id: "user-1",
        checks: JSON.stringify(checks),
        interval_seconds: 120,
      },
    ]);
  });

  it("lists saved checks for the scheduler", async () => {
    server = await startServer();
    const checks = [
      { id: "web", name: "Web", type: "tcp", target: "x", port: 80 },
    ];
    await server.request("POST", "/host-metrics/managers/health/7/config", {
      body: { checks, intervalSeconds: 5 },
    });
    const { createHostMetricsRepository } =
      await import("../../../features/host-metrics/repository.js");
    const repository = createHostMetricsRepository(
      await featureDbOf("host-metrics", server.mock.ctx.db),
    );
    // Below the minimum, so the default is stored.
    expect(await repository.listAllChecks()).toEqual([
      {
        userId: "user-1",
        hostId: 7,
        checks: JSON.stringify(checks),
        intervalSeconds: 300,
      },
    ]);
  });

  it("rejects invalid checks", async () => {
    server = await startServer();
    const response = await server.request(
      "POST",
      "/host-metrics/managers/health/7/config",
      { body: { checks: [{ id: "x" }] } },
    );
    expect(response.status).toBe(400);
  });
});

describe("manager access", () => {
  // A user the host was shared with at connect level.
  function connectOnly(server: TestServer) {
    const levels = ["connect"];
    server.mock.ctx.hosts.checkAccess = async (_hostId, level) => ({
      hasAccess: levels.includes(level),
      isOwner: false,
      isShared: true,
      permissionLevel: "connect",
    });
  }

  it("still lets a connect-level user read", async () => {
    server = await startServer();
    connectOnly(server);
    const response = await server.request(
      "GET",
      "/host-metrics/managers/health/7",
    );
    expect(response.status).not.toBe(403);
  });

  it("says a share without a login needs one, not that the host is gone", async () => {
    server = await startServer();
    connectOnly(server);
    server.mock.ctx.ssh.resolveHost = async () => null;
    const response = await server.request("POST", "/metrics/start/7");
    expect(response.status).toBe(403);
    expect(response.body.error).toContain("no login for this shared host");
  });

  it("gives the plain error to someone with no access at all", async () => {
    server = await startServer();
    server.mock.ctx.hosts.checkAccess = async () => ({
      hasAccess: false,
      isOwner: false,
      isShared: false,
    });
    const response = await server.request(
      "POST",
      "/host-metrics/managers/health/7/run",
      { body: {} },
    );
    expect(response.status).toBe(403);
    expect(response.body).toEqual({ error: "No access to this host" });
  });
});
