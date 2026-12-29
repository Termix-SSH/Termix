import fs from "node:fs";
import os from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => [] as unknown[]);
vi.mock("../../../notify/core-notify.js", () => ({
  sendCoreAlert: vi.fn(async (notification: unknown) => {
    sent.push(notification);
  }),
}));
const supervisor = vi.hoisted(() => ({ statuses: [] as unknown[] }));
vi.mock("../../../plugins/sandbox/supervisor.js", () => ({
  getSandboxSupervisor: () => ({ status: () => supervisor.statuses }),
}));

import {
  buildMemoryReport,
  checkMemoryOnce,
  currentMemoryReport,
  resetMemoryAlerts,
  type PluginMemoryReport,
} from "../../../plugins/sandbox/memory.js";
import { readMemoryLimit } from "../../../plugins/sandbox/memory-limit.js";

const GB = 1024 * 1024 * 1024;
const MB = 1024 * 1024;

afterEach(() => {
  sent.length = 0;
  resetMemoryAlerts();
});

describe("memory limit", () => {
  const files = (map: Record<string, string>) => (file: string) => {
    if (file in map) return map[file];
    throw new Error("ENOENT");
  };

  it("uses a cgroup v2 container limit", () => {
    expect(
      readMemoryLimit(
        files({ "/sys/fs/cgroup/memory.max": String(2 * GB) }),
        16 * GB,
      ),
    ).toEqual({ mb: 2048, source: "container" });
  });

  it("uses a cgroup v1 limit", () => {
    expect(
      readMemoryLimit(
        files({
          "/sys/fs/cgroup/memory/memory.limit_in_bytes": String(512 * MB),
        }),
        16 * GB,
      ),
    ).toEqual({ mb: 512, source: "container" });
  });

  it("falls back to the machine when there is no limit", () => {
    expect(
      readMemoryLimit(files({ "/sys/fs/cgroup/memory.max": "max" }), 8 * GB),
    ).toEqual({ mb: 8192, source: "system" });
    expect(
      readMemoryLimit(
        files({
          "/sys/fs/cgroup/memory/memory.limit_in_bytes": "9223372036854771712",
        }),
        8 * GB,
      ),
    ).toEqual({ mb: 8192, source: "system" });
    expect(readMemoryLimit(files({}), 4 * GB)).toEqual({
      mb: 4096,
      source: "system",
    });
  });
});

describe("memory report", () => {
  const status = (pluginId: string, rssMb: number | null, ready = true) => ({
    pluginId,
    state: ready ? ("ready" as const) : ("stopped" as const),
    alwaysOn: false,
    keepOnReason: null,
    rssMb,
    crashes: 0,
  });

  it("adds Termix and running plugins and warns past 80 percent", () => {
    const report = buildMemoryReport(
      [status("a", 50), status("b", null, false), status("c", 70)],
      200 * MB,
      { mb: 400, source: "container" },
    );
    expect(report.totalMb).toBe(320);
    expect(report.pluginsMb).toBe(120);
    expect(report.running).toBe(2);
    expect(report.plugins.map((p) => p.pluginId)).toEqual(["c", "a", "b"]);
    expect(report.low).toBe(false);
    expect(report.plugins.every((p) => p.busy === null)).toBe(true);

    const tight = buildMemoryReport([status("a", 150)], 200 * MB, {
      mb: 400,
      source: "container",
    });
    expect(tight.low).toBe(true);
  });
});

describe("current memory report", () => {
  // 20 plugins at 80 MB RSS each, most of it the node binary they share.
  const plugins = Array.from({ length: 20 }, (_, i) => ({
    pluginId: `p${i}`,
    state: "ready" as const,
    alwaysOn: false,
    keepOnReason: null,
    rssMb: 80,
    crashes: 0,
  }));
  const cgroup = (map: Record<string, string>) => {
    vi.spyOn(os, "totalmem").mockReturnValue(16 * GB);
    vi.spyOn(process, "memoryUsage").mockReturnValue({
      rss: 600 * MB,
    } as NodeJS.MemoryUsage);
    vi.spyOn(fs, "readFileSync").mockImplementation(((file: string) => {
      if (file in map) return map[file];
      throw new Error("ENOENT");
    }) as typeof fs.readFileSync);
  };
  const v2 = (current: number, inactive: number) => ({
    "/sys/fs/cgroup/memory.max": String(2 * GB),
    "/sys/fs/cgroup/memory.current": `${current}\n`,
    "/sys/fs/cgroup/memory.stat": `anon 1\nactive_file 2\ninactive_file ${inactive}\n`,
  });

  beforeEach(() => {
    supervisor.statuses.splice(0, Infinity, ...plugins);
  });
  afterEach(() => vi.restoreAllMocks());

  it("uses the container's working set instead of summed RSS", async () => {
    cgroup(v2(900 * MB, 53 * MB));
    const report = await currentMemoryReport();
    expect(report.totalSource).toBe("cgroup");
    expect(report.totalMb).toBe(847);
    expect(report.pluginsMb).toBe(1600);
    expect(report.limitMb).toBe(2048);
    expect(report.low).toBe(false);
    await expect(checkMemoryOnce()).resolves.toBe(false);
    expect(sent).toHaveLength(0);
  });

  it("still warns when the container really is short", async () => {
    cgroup(v2(1840 * MB, 80 * MB));
    expect((await currentMemoryReport()).totalMb).toBe(1760);
    await expect(checkMemoryOnce()).resolves.toBe(true);
    expect(String((sent[0] as { body: string }).body)).toContain(
      "1760 MB of 2048 MB",
    );
  });

  it("keeps raw usage when the cache sample is as large as usage", async () => {
    cgroup(v2(1840 * MB, 1850 * MB));
    const report = await currentMemoryReport();
    expect(report.totalMb).toBe(1840);
    expect(report.low).toBe(true);
  });

  it("keeps raw usage when the cache sample is malformed", async () => {
    cgroup(v2(1600 * MB, -100 * MB));
    expect((await currentMemoryReport()).totalMb).toBe(1600);
    cgroup(v2(1600 * MB, Number.NaN));
    const report = await currentMemoryReport();
    expect(report.totalMb).toBe(1600);
    expect(report.low).toBe(false);
  });

  it("reads cgroup v1 usage less inactive page cache", async () => {
    cgroup({
      "/sys/fs/cgroup/memory/memory.limit_in_bytes": String(2 * GB),
      "/sys/fs/cgroup/memory/memory.usage_in_bytes": String(700 * MB),
      "/sys/fs/cgroup/memory/memory.stat": `inactive_file 5\ntotal_inactive_file ${200 * MB}\n`,
    });
    expect((await currentMemoryReport()).totalMb).toBe(500);
  });

  it("falls back to summed RSS without a readable usage file", async () => {
    cgroup({ "/sys/fs/cgroup/memory.max": String(2 * GB) });
    const report = await currentMemoryReport();
    expect(report.totalMb).toBe(2200);
    expect(report.totalSource).toBe("rss");
    expect(report.low).toBe(true);
  });

  it("uses the cgroup's working set in a container without a limit", async () => {
    // docker run without --memory: memory.max is "max", the cgroup still counts.
    cgroup({
      ...v2(900 * MB, 53 * MB),
      "/sys/fs/cgroup/memory.max": "max",
    });
    const report = await currentMemoryReport();
    expect(report.limitSource).toBe("system");
    expect(report.limitMb).toBe(16 * 1024);
    expect(report.totalSource).toBe("cgroup");
    expect(report.totalMb).toBe(847);
  });

  it("sums RSS on a host, where the root cgroup has no usage file", async () => {
    cgroup({});
    const report = await currentMemoryReport();
    expect(report.limitSource).toBe("system");
    expect(report.totalSource).toBe("rss");
    expect(report.totalMb).toBe(2200);
  });

  it("sums RSS with cgroup v1 and no limit, whose root usage is the whole machine", async () => {
    cgroup({
      "/sys/fs/cgroup/memory/memory.limit_in_bytes": String(2 ** 63 - 4096),
      "/sys/fs/cgroup/memory/memory.usage_in_bytes": String(12 * GB),
      "/sys/fs/cgroup/memory/memory.stat": `total_inactive_file ${GB}\n`,
    });
    const report = await currentMemoryReport();
    expect(report.totalSource).toBe("rss");
    expect(report.totalMb).toBe(2200);
  });
});

describe("memory alert", () => {
  const report = (low: boolean): PluginMemoryReport => ({
    core: { rssMb: 300 },
    plugins: [],
    totalMb: 900,
    totalSource: "cgroup",
    pluginsMb: 600,
    running: 10,
    limitMb: 1000,
    limitSource: "container",
    low,
  });

  it("tells admins once a day while memory stays low", async () => {
    let now = 1_000_000;
    const clock = () => now;
    await expect(
      checkMemoryOnce(async () => report(true), clock),
    ).resolves.toBe(true);
    now += 60 * 60_000;
    await expect(
      checkMemoryOnce(async () => report(true), clock),
    ).resolves.toBe(false);
    now += 24 * 60 * 60_000;
    await expect(
      checkMemoryOnce(async () => report(true), clock),
    ).resolves.toBe(true);
    expect(sent).toHaveLength(2);
    expect(sent[0]).toMatchObject({ audience: "admins", severity: "warning" });
    expect(String((sent[0] as { body: string }).body)).toContain(
      "900 MB of 1000 MB",
    );
  });

  it("stays quiet with enough memory", async () => {
    await expect(checkMemoryOnce(async () => report(false))).resolves.toBe(
      false,
    );
    expect(sent).toHaveLength(0);
  });
});
