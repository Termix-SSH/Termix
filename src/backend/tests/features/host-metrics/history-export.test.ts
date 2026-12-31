import { afterEach, describe, expect, it, vi } from "vitest";
import { startServer, type TestServer } from "./server";
import { createHostMetricsRepository } from "../../../features/host-metrics/repository.js";
import {
  compareHosts,
  csvPages,
  parseMetrics,
  parseSpan,
} from "../../../features/host-metrics/history-export.js";
import { csvLine, isoWithOffset } from "../../../utils/csv.js";
import { netRate } from "../../../../types/host-metrics/net-rate.js";
import { bucketize } from "../../../../types/host-metrics/series.js";
import { featureDbOf } from "../../fixtures/feature-context.js";

let server: TestServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

const stamp = (ms: number) =>
  new Date(ms).toISOString().slice(0, 19).replace("T", " ");

function insert(hostId: number, at: number, cpu: number, rx = 0) {
  server!.db.sqlite
    .prepare(
      "INSERT INTO p_host_metrics_host_metrics_history (host_id, ts, cpu_percent, net_rx_bytes) VALUES (?, ?, ?, ?)",
    )
    .run(hostId, stamp(at), cpu, rx);
}

/** The mock grants everyone, so user-2 is turned away here. */
function onlyOwner() {
  server!.mock.ctx.hosts.checkAccess = async () => ({
    hasAccess: server!.mock.ctx.currentActor() !== "user-2",
    isOwner: false,
    isShared: false,
  });
}

const download = (path: string, user = "user-1") =>
  server!.request("GET", path, { user });

describe("csv safety", () => {
  it("never lets a text cell start a formula", () => {
    for (const bad of ["=1+1", "+1", "-1", "@SUM(A1)", "\t=1"]) {
      expect(csvLine([bad]).startsWith("'") || csvLine([bad])[1] === "'").toBe(
        true,
      );
    }
    expect(csvLine(["a,b", 'say "hi"', -5, null])).toBe(
      '"a,b","say ""hi""",-5,\r\n',
    );
  });

  it("writes an offset, and UTC for a zone that does not exist", () => {
    const at = Date.parse("2026-07-01T00:00:00Z");
    expect(isoWithOffset(at, "Asia/Kolkata")).toBe("2026-07-01T05:30:00+05:30");
    expect(isoWithOffset(at, "America/Chicago")).toBe(
      "2026-06-30T19:00:00-05:00",
    );
    expect(isoWithOffset(at, "Nowhere/Land")).toBe("2026-07-01T00:00:00+00:00");
  });
});

describe("rates and buckets", () => {
  it("turns counters into bytes per second", () => {
    expect(netRate(1000, 7000, 60)).toBe(100);
    expect(netRate(7000, 1000, 60)).toBeNull();
    expect(netRate(null, 1000, 60)).toBeNull();
    expect(netRate(0, 10, 0)).toBeNull();
  });

  it("lines up samples with different poll times", () => {
    expect(
      bucketize(
        [
          { at: 5, value: 10 },
          { at: 55, value: 20 },
          { at: 130, value: 4 },
          { at: 999, value: 1 },
        ],
        0,
        60,
        3,
      ),
    ).toEqual([15, null, 4]);
  });

  it("reads the range and metrics asked for", () => {
    expect(parseMetrics("disk,cpu,nope")).toEqual(["cpu", "disk"]);
    expect(parseMetrics("")).toHaveLength(6);
    expect(parseSpan({ days: "2" }, 3 * 86_400_000)).toEqual({
      from: 86_400_000,
      to: 3 * 86_400_000,
    });
    expect(parseSpan({ days: "91" })).toBeNull();
    expect(parseSpan({ from: "2026-02-02", to: "2026-02-01" })).toBeNull();
    expect(parseSpan({ from: "bad" })).toBeNull();
  });
});

describe("export", () => {
  it("writes every row once, a stretch of time at a time", async () => {
    server = await startServer();
    const day = 86_400_000;
    const to = Date.parse("2026-12-01T00:00:00Z");
    const from = to - 4 * day;
    server.db.sqlite.transaction(() => {
      // Every six hours, so samples sit right on the edges of each day.
      for (let at = from; at <= to; at += day / 4) insert(7, at, 1);
    })();
    const repository = createHostMetricsRepository(
      await featureDbOf("host-metrics", server.mock.ctx.db),
    );
    const read = vi.spyOn(repository, "listSamples");
    const lines = async (span: { from: number; to: number }) => {
      let csv = "";
      for await (const chunk of csvPages(repository, 7, ["cpu"], span, "UTC")) {
        csv += chunk;
      }
      const times = csv.trim().split("\r\n").slice(1);
      expect(new Set(times).size).toBe(times.length);
      return times.length;
    };
    expect(await lines({ from, to })).toBe(17);
    expect(read).toHaveBeenCalledTimes(5);
    read.mockClear();
    // Decades cost no more reads than a few months.
    expect(await lines({ from: 0, to })).toBe(17);
    expect(read.mock.calls.length).toBeLessThanOrEqual(101);
  });

  it("downloads the chosen metrics with units in the headers", async () => {
    server = await startServer();
    const now = Date.now();
    insert(7, now - 120_000, 10, 0);
    insert(7, now - 60_000, 20, 6000);
    const res = await fetchText(
      "/metrics/export/7?metrics=cpu,net_rx&zone=UTC&days=1",
    );
    const lines = res.trim().split("\r\n");
    expect(lines[0]).toBe("time,CPU (%),Network received (bytes/s)");
    expect(lines[1]).toMatch(/\+00:00,10,$/);
    expect(lines[2]).toMatch(/\+00:00,20,100$/);
  });

  it("keeps percentages short", async () => {
    server = await startServer();
    insert(7, Date.now() - 60_000, 3.5786572159873993);
    const res = await fetchText("/metrics/export/7?metrics=cpu&days=1");
    expect(res.trim().split("\r\n")[1]).toMatch(/,3\.6$/);
  });

  it("refuses someone without access, and bad input", async () => {
    server = await startServer();
    onlyOwner();
    expect((await download("/metrics/export/7", "user-2")).status).toBe(403);
    expect((await download("/metrics/export/x")).status).toBe(400);
    expect((await download("/metrics/export/7?days=500")).status).toBe(400);
  });
});

describe("compare", () => {
  it("puts hosts in the same time buckets", async () => {
    server = await startServer({ hosts: [7, 8] });
    const now = Date.parse("2026-12-01T12:00:00Z");
    insert(7, now - 50_000, 10);
    insert(8, now - 20_000, 30);
    const repository = createHostMetricsRepository(
      await featureDbOf("host-metrics", server.mock.ctx.db),
    );
    const result = await compareHosts(repository, [7, 8], "cpu", "1h", now);
    expect(result.ts).toHaveLength(60);
    expect(result.series.map((s) => [s.hostId, s.values.at(-1)])).toEqual([
      [7, 10],
      [8, 30],
    ]);
  });

  it("widens the buckets for a host that is polled slowly", async () => {
    server = await startServer({ hosts: [7] });
    const now = Date.parse("2026-12-01T12:00:00Z");
    for (let i = 1; i <= 12; i++) insert(7, now - i * 300_000, i);
    const repository = createHostMetricsRepository(
      await featureDbOf("host-metrics", server.mock.ctx.db),
    );
    const result = await compareHosts(repository, [7], "cpu", "1h", now);
    expect(result.ts).toHaveLength(12);
    expect(result.series[0].values).not.toContain(null);
  });

  it("answers only for hosts the caller can see, eight at most", async () => {
    server = await startServer({ hosts: [7, 8] });
    onlyOwner();
    insert(7, Date.now() - 1000, 10);
    const mine = await download("/metrics/compare?hostIds=7,8&range=7d");
    expect(mine.status).toBe(200);
    expect(mine.body.series).toHaveLength(2);
    const other = await download("/metrics/compare?hostIds=7,8", "user-2");
    expect(other.body.series).toEqual([]);
    expect((await download("/metrics/compare")).status).toBe(400);
    expect(
      (await download("/metrics/compare?hostIds=1,2,3,4,5,6,7,8,9")).status,
    ).toBe(400);
  });
});

async function fetchText(path: string): Promise<string> {
  return (await server!.text(path)).text;
}
