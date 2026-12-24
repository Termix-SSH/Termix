import { describe, expect, it } from "vitest";
import {
  coversNeeds,
  FactStore,
} from "../../../../features/host-metrics/widgets/facts.js";

const MINUTE = 60_000;
const cards = (...ids: string[]) => new Set(ids);

describe("FactStore", () => {
  it("reads facts for the cards shown, on their own interval", () => {
    const store = new FactStore();
    expect(store.due(1, cards(), 0)).toEqual(new Set(["cores"]));
    expect(store.due(1, null, 0).size).toBe(9);

    const at = store.get(1).at;
    at.cores = at.ports = at.updates = 0;
    const needs = cards("ports", "updates");
    expect(store.due(1, needs, 4 * MINUTE).size).toBe(0);
    expect(store.due(1, needs, 5 * MINUTE)).toEqual(
      new Set(["cores", "ports"]),
    );
    expect(store.due(1, needs, 360 * MINUTE)).toContain("updates");
  });

  it("reads them again when someone opens the page, but not updates", () => {
    const store = new FactStore();
    const at = store.get(1).at;
    at.cores = at.ports = at.updates = 0;
    store.reopened(1, cards("ports", "updates"), MINUTE / 2);
    expect(at).toHaveProperty("ports");
    store.reopened(1, cards("ports", "updates"), 2 * MINUTE);
    expect(at).not.toHaveProperty("ports");
    expect(at).toHaveProperty("updates");
    // Unknown hosts are not added.
    store.reopened(2, null, 0);
    expect(store.due(2, cards(), 0)).toEqual(new Set(["cores"]));
  });

  it("checks updates again after a restart and forgets a deleted host", () => {
    const store = new FactStore();
    store.get(1).answered = true;
    store.get(1).at.updates = 0;
    store.restarted(1);
    expect(store.updatesWaiting(1, cards("updates"))).toBe(true);
    expect(store.updatesWaiting(1, cards())).toBe(false);
    store.delete(1);
    expect(store.get(1).answered).toBeUndefined();
  });
});

describe("coversNeeds", () => {
  it("tells if a sample has what a viewer shows", () => {
    expect(coversNeeds(null, cards("ports"))).toBe(true);
    expect(coversNeeds(cards("ports"), null)).toBe(false);
    expect(coversNeeds(cards("ports", "gpu"), cards("gpu"))).toBe(true);
    expect(coversNeeds(cards("ports"), cards("gpu"))).toBe(false);
  });
});
