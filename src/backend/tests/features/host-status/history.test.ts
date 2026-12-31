import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../database/repositories/factory.js", () =>
  import("../../fixtures/feature-harness.js").then(
    (m) => m.mockRepositoryFactory,
  ),
);
vi.mock("../../../database/db/connection.js", () => ({ getDb: vi.fn() }));
vi.mock("../../../plugins/ctx-probe.js", () => ({
  loadProbeTargets: async () => [],
  probeHost: async () => true,
}));

import {
  startFeature,
  type FeatureServer,
} from "../../fixtures/feature-harness.js";
import { manifest } from "../../../features/host-status/manifest.js";
import { migrations } from "../../../features/host-status/migrations.js";
import {
  FLAP_LIMIT,
  StatusRecorder,
} from "../../../features/host-status/recorder.js";
import { createStatusHistoryRepository } from "../../../features/host-status/repository.js";
import { historyCsv } from "../../../features/host-status/history-routes.js";
import { keptDays } from "../../../features/host-status/history.js";
import { hostStatus } from "../../../plugins/host-status-provider.js";

const MINUTE = 60_000;
const DAY = 86_400_000;

let server: FeatureServer | null = null;

afterEach(async () => {
  hostStatus.stop();
  await server?.close();
  server = null;
});

/** Host 7 belongs to user-1; nobody else can see it. */
async function boot() {
  server = await startFeature({
    manifest,
    migrations,
    load: () => import("../../../features/host-status/index.js"),
  });
  server.sqlite
    .prepare("INSERT INTO ssh_data (id, name) VALUES (7, 'web'), (8, 'db')")
    .run();
  const { getActor } = await import("../../../plugins/actor.js");
  Object.assign(server.ctx, {
    currentActor: getActor,
    hosts: {
      checkAccess: async () => ({ hasAccess: getActor() !== "user-2" }),
      withAccess: async (ids: number[]) =>
        new Set(getActor() === "user-2" ? [] : ids),
      get: async () => ({ name: "web" }),
    },
  });
  return server;
}

function recorder(start: number) {
  const repository = createStatusHistoryRepository(server!.ctx.db);
  let now = start;
  const record = new StatusRecorder(
    repository,
    () => now,
    (error) => {
      throw error;
    },
  );
  return {
    repository,
    record,
    at: (value: number) => (now = value),
    rows: () =>
      server!.sqlite
        .prepare(
          "SELECT host_id AS host, state, down_share AS down FROM p_host_status_changes ORDER BY ts, id",
        )
        .all() as Array<{ host: number; state: string; down: number | null }>,
  };
}

describe("recorder", () => {
  it("keeps changes only", async () => {
    await boot();
    const start = Date.now() - DAY;
    const t = recorder(start);
    for (const [minute, state] of [
      [0, "online"],
      [1, "online"],
      [2, "offline"],
      [3, "offline"],
      [4, "online"],
      [5, "paused"],
    ] as const) {
      t.at(start + minute * MINUTE);
      await t.record.record(7, state);
    }
    await t.record.record(8, "paused");
    expect(t.rows().map((row) => row.state)).toEqual([
      "online",
      "offline",
      "online",
      "paused",
    ]);
  });

  it("marks the time Termix was off", async () => {
    await boot();
    const start = Date.now() - DAY;
    const t = recorder(start);
    await t.record.record(7, "online");
    t.at(start + 60 * MINUTE);
    await t.record.markOff(start + 59 * MINUTE);
    expect(t.rows()).toHaveLength(1);
    await t.record.markOff(start + 10 * MINUTE);
    await t.record.markOff(start + 10 * MINUTE);
    expect(t.rows().map((row) => row.state)).toEqual(["online", "off"]);
  });

  it("folds a flapping host into one row an hour", async () => {
    await boot();
    const start = Date.now() - DAY;
    const t = recorder(start);
    for (let i = 0; i < 100; i++) {
      t.at(start + i * MINUTE);
      await t.record.record(7, i % 2 ? "offline" : "online");
      await t.record.tick();
    }
    const rows = t.rows();
    expect(rows.length).toBeLessThanOrEqual(FLAP_LIMIT + 4);
    const flapping = rows.filter((row) => row.state === "flapping");
    expect(flapping.length).toBeGreaterThan(0);
    expect(flapping[0].down).toBeGreaterThan(0.4);
    expect(flapping[0].down).toBeLessThan(0.6);

    // Calm again for a while: the plain state comes back.
    t.at(start + 130 * MINUTE);
    await t.record.tick();
    expect(t.rows().at(-1)!.state).toBe("offline");
  });

  it("ends flapping at once when checks are paused", async () => {
    await boot();
    const start = Date.now() - DAY;
    const t = recorder(start);
    for (let i = 0; i <= FLAP_LIMIT + 2; i++) {
      t.at(start + i * MINUTE);
      await t.record.record(7, i % 2 ? "offline" : "online");
    }
    t.at(start + 20 * MINUTE);
    await t.record.record(7, "paused");
    expect(t.rows().at(-1)!.state).toBe("paused");
  });
});

describe("repository", () => {
  it("prunes old rows and keeps what says the state", async () => {
    await boot();
    const t = recorder(0);
    const now = Date.now();
    await t.repository.add(7, now - 200 * DAY, "online");
    await t.repository.add(7, now - 150 * DAY, "offline");
    await t.repository.add(7, now - DAY, "online");
    await t.repository.add(8, now - 120 * DAY, "online");
    await t.repository.prune(now - 90 * DAY);
    expect(t.rows().map((row) => [row.host, row.state])).toEqual([
      [7, "offline"],
      [8, "online"],
      [7, "online"],
    ]);
  });

  it("keeps a sensible number of days", () => {
    expect(keptDays(undefined)).toBe(90);
    expect(keptDays(0)).toBe(90);
    expect(keptDays("30")).toBe(30);
    expect(keptDays(5000)).toBe(365);
  });
});

describe("routes", () => {
  async function outage() {
    await boot();
    const now = Date.now();
    const t = recorder(0);
    await t.repository.add(7, now - 10 * DAY, "online");
    await t.repository.add(7, now - 2 * DAY, "offline");
    await t.repository.add(7, now - DAY, "online");
    return t;
  }

  it("shows an outage and the percent after a host went offline and back", async () => {
    await outage();
    const res = await server!.request("GET", "/history/7");
    expect(res.status).toBe(200);
    expect(res.body.outages).toHaveLength(1);
    expect(res.body.outages[0].ms).toBeCloseTo(DAY, -4);
    expect(res.body.percent["7"]).toBeCloseTo(600 / 7, 2);
    expect(res.body.percent["30"]).toBeCloseTo(90, 2);
  });

  it("gives the percent of the hosts asked for and seen", async () => {
    await outage();
    const res = await server!.request("GET", "/history?hostIds=7,8&days=7");
    expect(res.body.percent["7"]).toBeCloseTo(600 / 7, 2);
    expect(res.body.percent["8"]).toBeNull();
    const other = await server!.request("GET", "/history?hostIds=7", {
      user: "user-2",
    });
    expect(other.body.percent).toEqual({});
  });

  it("refuses someone without access, and bad ids", async () => {
    await outage();
    for (const path of ["/history/7", "/history/7/csv"]) {
      const res = await server!.request("GET", path, { user: "user-2" });
      expect(res.status).toBe(403);
    }
    expect((await server!.request("GET", "/history/x")).status).toBe(400);
    expect(
      (await server!.request("GET", "/history/7", { user: "" })).status,
    ).toBe(401);
  });

  it("downloads the changes as CSV", async () => {
    await outage();
    const res = await fetch(`${server!.url}/history/7/csv?zone=UTC`, {
      headers: { "x-test-user": "user-1" },
    });
    expect(res.headers.get("content-disposition")).toContain(
      "termix-online-web.csv",
    );
    const lines = (await res.text()).trim().split("\r\n");
    expect(lines[0]).toBe("from,to,state,duration (seconds),down share (%)");
    expect(lines).toHaveLength(4);
    expect(lines[2]).toMatch(/\+00:00,.*,offline,86400,$/);
  });

  it("writes times in the zone asked for", () => {
    const csv = historyCsv(
      {
        from: 0,
        to: 1000,
        keptDays: 90,
        outages: [],
        percent: { "7": 1, "30": 1, "90": 1 },
        segments: [
          {
            from: Date.parse("2026-12-01T12:00:00Z"),
            to: Date.parse("2026-12-01T13:00:00Z"),
            state: "flapping",
            down: 0.5,
          },
        ],
      },
      "America/Chicago",
    );
    expect(csv).toContain(
      "2026-12-01T06:00:00-06:00,2026-12-01T07:00:00-06:00,flapping,3600,50.00%",
    );
  });
});
