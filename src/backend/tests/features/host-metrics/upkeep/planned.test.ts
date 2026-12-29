import { describe, expect, it } from "vitest";
import { PlannedOutages } from "../../../../features/host-metrics/upkeep/planned.js";
import { outagePlanned, planOutage } from "../../../../hosts/maintenance.js";

describe("the time a host is down on purpose", () => {
  it("is left out of online history, also after a restart of Termix", async () => {
    let saved: unknown = null;
    const kv = {
      get: async () => saved,
      set: async (_key: string, value: unknown) => {
        saved = structuredClone(value);
      },
    } as never;
    const from = Date.now();
    const outages = new PlannedOutages(kv);
    await outages.set(7, from, from + 900_000);
    expect(outagePlanned(7)).toBe(true);
    // It came back early, so the end moves.
    await outages.set(7, from, from + 60_000);
    const later = new PlannedOutages(kv);
    const found = await later.source([7, 8], from - 1000, from + 1_000_000);
    expect([...found]).toEqual([[7, [{ from, to: from + 60_000 }]]]);
    await later.end(7, from);
    expect(outagePlanned(7)).toBe(false);
  });

  it("lasts after a shut down until the host is on again", async () => {
    let saved: unknown = null;
    const kv = {
      get: async () => saved,
      set: async (_key: string, value: unknown) => {
        saved = structuredClone(value);
      },
    } as never;
    const from = Date.now();
    await new PlannedOutages(kv).stayOff(8, from);
    planOutage(8, null);
    // Termix restarted meanwhile.
    const later = new PlannedOutages(kv);
    await later.restore();
    expect(outagePlanned(8, from + 24 * 60 * 60_000)).toBe(true);
    await later.back(7);
    expect(outagePlanned(8)).toBe(true);
    await later.back(8);
    expect(outagePlanned(8)).toBe(false);
  });

  it("is not over when a restarting host still answers", async () => {
    const outages = new PlannedOutages({
      get: async () => null,
      set: async () => {},
    } as never);
    await outages.set(9, Date.now(), Date.now() + 60_000);
    await outages.back(9);
    expect(outagePlanned(9)).toBe(true);
    planOutage(9, null);
  });
});
