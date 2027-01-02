import { describe, expect, it } from "vitest";
import { ExpiringMap } from "../../utils/expiring-map.js";

describe("ExpiringMap", () => {
  it("never gives out a value at or after its end", () => {
    const map = new ExpiringMap<string | null>(100);
    map.set("a", "x", { now: 0 });
    map.set("none", null, { now: 0 });
    expect(map.get("a", 99)).toBe("x");
    // Null is a value, not a miss.
    expect(map.get("none", 99)).toBeNull();
    expect(map.get("a", 100)).toBeUndefined();
    expect(map.get("a", 50)).toBeUndefined();
  });

  it("takes a value once, and an expired one never", () => {
    const map = new ExpiringMap<string>(100);
    map.set("a", "x", { now: 0 });
    expect(map.take("a", 10)).toBe("x");
    expect(map.take("a", 10)).toBeUndefined();
    map.set("a", "x", { now: 0 });
    expect(map.take("a", 100)).toBeUndefined();
    expect(map.size).toBe(0);
  });

  it("drops the expired and then the oldest when it is full", () => {
    const map = new ExpiringMap<number>(100, 2);
    map.set("a", 1, { now: 0 });
    map.set("b", 2, { now: 10 });
    // Set again, so it is the newest.
    map.set("a", 3, { now: 20 });
    expect(map.values(20)).toEqual([2, 3]);
    map.set("c", 4, { now: 30 });
    expect(map.values(30)).toEqual([3, 4]);
    map.set("d", 5, { now: 125, ttlMs: 5 });
    expect(map.values(125)).toEqual([4, 5]);
    expect(map.values(130)).toEqual([]);
  });

  it("drops expired shorter-TTL entries before evicting an older live entry", () => {
    const map = new ExpiringMap<string>(10_000, 2);
    map.set("long", "keep", { ttlMs: 60_000, now: 0 });
    map.set("short", "stale", { ttlMs: 1_000, now: 0 });
    map.set("fresh", "new", { ttlMs: 10_000, now: 5_000 });
    expect(map.get("long", 5_000)).toBe("keep");
    expect(map.get("short", 5_000)).toBeUndefined();
    expect(map.get("fresh", 5_000)).toBe("new");
    expect(map.size).toBe(2);
  });

  it("sweeps expired entries behind a longer-TTL head on set", () => {
    const map = new ExpiringMap<string>(10_000);
    map.set("long", "keep", { ttlMs: 60_000, now: 0 });
    map.set("short", "stale", { ttlMs: 1_000, now: 0 });
    map.set("fresh", "new", { ttlMs: 10_000, now: 5_000 });
    expect(map.size).toBe(2);
    expect(map.values(5_000)).toEqual(["keep", "new"]);
  });

  it("forgets on request", () => {
    const map = new ExpiringMap<number, number>(100);
    map.set(1, 1);
    map.set(2, 2);
    expect(map.delete(1)).toBe(true);
    map.clear();
    expect(map.size).toBe(0);
  });
});
