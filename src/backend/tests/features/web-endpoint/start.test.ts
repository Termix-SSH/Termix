import { afterEach, describe, expect, it, vi } from "vitest";
import { hostImportNormalizer } from "../../../features/web-endpoint/host-import.js";
import { start } from "../../../features/web-endpoint/index.js";
import { fakeSavedSchedules } from "../../fixtures/saved-schedules.js";

const stops: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

/** What one start of the server gives the feature; the rows stay. */
function feature(schedules = fakeSavedSchedules()) {
  const seen = { router: null as unknown, provided: new Map() };
  const ctx = {
    id: "web-endpoint",
    http: {
      router: (options: unknown) => {
        seen.router = options;
        return { use: vi.fn(), post: vi.fn(), get: vi.fn() };
      },
    },
    ws: { upgrade: vi.fn() },
    rbac: { require: vi.fn() },
    kv: {},
    schedule: {
      saved: (
        name: string,
        options: Parameters<typeof schedules.savedSchedules.register>[1],
      ) => {
        const kind = `web-endpoint.${name}`;
        const registered = schedules.savedSchedules.register(kind, options);
        stops.push(registered.stop);
        return registered.schedule;
      },
    },
    disposables: { add: vi.fn() },
    registry: {
      provide: (key: string, value: unknown) => seen.provided.set(key, value),
    },
  };
  return { ctx: ctx as never, seen, schedules };
}

describe("the built-in feature", () => {
  it("opens only the ticket path without a login", async () => {
    const { ctx, seen } = feature();
    await start(ctx);
    expect(seen.router).toMatchObject({ public: ["/p/*"] });
    const key = "web-endpoint.hostImportNormalizer";
    expect(seen.provided.get(key)).toBe(hostImportNormalizer);
  });

  it("checks certificates daily at a time it keeps, and once soon", async () => {
    const first = feature();
    await start(first.ctx);
    const { rows } = first.schedules;
    expect(rows.map((row) => row.item)).toEqual(["daily", "first"]);
    expect(JSON.parse(rows[0].timing).cron).toMatch(
      /^\d{1,2} \d{1,2} \* \* \*$/,
    );
    const soon = Date.parse(rows[1].nextRunAt) - Date.now();
    expect(soon).toBeLessThanOrEqual(10 * 60_000);
    expect(soon).toBeGreaterThan(60_000);

    const before = structuredClone(rows);
    // A restart.
    await start(feature(fakeSavedSchedules(rows)).ctx);
    expect(rows).toEqual(before);
  });
});
