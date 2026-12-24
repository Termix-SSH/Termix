import { describe, expect, it } from "vitest";
import {
  backendRssMb,
  countRequests,
  limitFailures,
  limitTable,
  lowestSample,
  median,
  newestDevBranch,
  overBudget,
  parseArgs,
  percentile,
  requestKey,
  SETUP_BUTTONS,
} from "./budgets/lib.mjs";

describe("budget scripts", () => {
  it("skips setup before pressing Next on the plugin choice", () => {
    const pick = (labels: string[]) =>
      SETUP_BUTTONS.map((re) => labels.find((l) => re.test(l))).find(Boolean);
    expect(pick(["Next", "Skip setup"])).toBe("Skip setup");
    expect(pick(["Back", "Next"])).toBe("Next");
    expect(pick(["Next step"])).toBeUndefined();
  });

  it("reads flags", () => {
    expect(
      parseArgs(["--url", "http://x", "--warm", "--out", "r.json"]),
    ).toEqual({ url: "http://x", warm: true, out: "r.json" });
  });

  it("counts requests with ids folded", () => {
    expect(requestKey("get", "http://h/api/hosts/12/status")).toBe(
      "GET /api/hosts/:id/status",
    );
    expect(
      countRequests([
        { method: "GET", url: "http://h/rbac/permissions/me" },
        { method: "GET", url: "http://h/rbac/permissions/me" },
        { method: "GET", url: "http://h/hosts/1" },
        { method: "GET", url: "http://h/hosts/2" },
      ]),
    ).toEqual([
      { key: "GET /hosts/:id", count: 2 },
      { key: "GET /rbac/permissions/me", count: 2 },
    ]);
  });

  it("adds the backend's memory from the processes report", () => {
    expect(
      backendRssMb({
        core: { rssMb: 200 },
        plugins: [{ rssMb: 50 }, { rssMb: null }, { rssMb: 61.4 }],
      }),
    ).toBe(311);
    expect(backendRssMb(null)).toBeNull();
  });

  it("fails values over budget and missing ones", () => {
    const budgets = {
      framesAfterLogin: 30,
      jsHeapMb: 250,
      backendRssMb: 2500,
      timeToDashboardMs: 8000,
    };
    expect(
      overBudget(
        {
          framesAfterLogin: 24,
          jsHeapMb: 300,
          backendRssMb: null,
          timeToDashboardMs: 2000,
        },
        budgets,
      ),
    ).toEqual([
      { field: "jsHeapMb", value: 300, limit: 250 },
      { field: "backendRssMb", value: null, limit: 2500 },
    ]);
    expect(
      overBudget({ framesAfterLogin: 1 }, { framesAfterLogin: 30 }),
    ).toEqual([]);
    expect(
      overBudget(
        { firstLoadJsKb: 900, allHostsMs: 400 },
        { firstLoadJsKb: 800, allHostsMs: 1000 },
      ),
    ).toEqual([{ field: "firstLoadJsKb", value: 900, limit: 800 }]);
  });

  it("requires every configured server measurement", () => {
    const limits = {
      idleRssMb: 210,
      inUseRssMb: 315,
      idleWorkingSetMb: 210,
      inUseWorkingSetMb: 315,
      imageMb: 400,
      freshStartMs: 3500,
      startMs: 3500,
    };
    expect(overBudget({}, limits)).toHaveLength(7);
    expect(overBudget(limits, limits)).toEqual([]);
    expect(overBudget({ ...limits, startMs: 3501 }, limits)).toEqual([
      { field: "startMs", value: 3501, limit: 3500 },
    ]);
  });

  it("picks the newest dev branch", () => {
    expect(
      newestDevBranch([
        "refs/heads/main",
        "refs/heads/dev-1.2.0",
        "refs/heads/dev-1.10.0",
        "refs/heads/dev-1.9.3",
        "refs/heads/feature-x",
      ]),
    ).toBe("dev-1.10.0");
    expect(newestDevBranch(["refs/heads/main"])).toBeNull();
  });

  it("keeps the lowest memory read over the idle window", async () => {
    const reads = [2966, null, 2338, 2400];
    const waits: number[] = [];
    const lowest = await lowestSample(() => reads.shift() ?? null, {
      windowMs: 15000,
      everyMs: 5000,
      sleep: async (ms: number) => {
        waits.push(ms);
      },
    });
    expect(lowest).toBe(2338);
    expect(waits).toEqual([5000, 5000, 5000]);
  });

  it("reads once when there is no idle window", async () => {
    let calls = 0;
    const lowest = await lowestSample(() => ++calls * 100, {
      windowMs: 0,
      everyMs: 5000,
      sleep: async () => {},
    });
    expect(lowest).toBe(100);
    expect(calls).toBe(1);
  });

  it("takes the median and the 95th percentile", () => {
    const values = Array.from({ length: 20 }, (_, i) => 20 - i);
    expect(median([9, 1, 5])).toBe(5);
    expect(percentile(values, 95)).toBe(19);
    expect(percentile([3], 95)).toBe(3);
    expect(percentile([], 50)).toBeNull();
  });

  it("fails numbers over their limit and missing ones", () => {
    const limits = { terminalOpenMs: 100, keyToScreenMs: 50, hostsOpenMs: 10 };
    const result = { terminalOpenMs: 100, keyToScreenMs: 51 };
    expect(limitFailures(result, limits)).toEqual([
      "keyToScreenMs is 51, the limit is 50",
      "hostsOpenMs is missing, the limit is 10",
    ]);
    expect(limitTable("Feel", result, limits)).toContain(
      "| keyToScreenMs | 51 | 50 | over |",
    );
  });
});
