import { describe, expect, it } from "vitest";
import {
  DEFAULT_OVERVIEW,
  decodeSlots,
  defaultOverview,
  encodeSlots,
  overviewCardSize,
  packCards,
  resetOverview,
  resolveOverview,
  saveOverview,
  setOwnOverview,
  tileCardId,
} from "@/hosts/overview/overview-layout";
import type { TileSlot } from "@/components/card-grid/layout";

const cpu = tileCardId("host-metrics.cpu");
const swap = tileCardId("host-metrics.swap");
const tunnels = tileCardId("tunnels.list");
const all = [...DEFAULT_OVERVIEW, swap, tunnels];
const noDocker = all.filter((id) => id !== "containers");
const ids = (slots: TileSlot[]) => slots.map((slot) => slot.id);

describe("overview layout", () => {
  it("packs rows so the last card fills the row", () => {
    const slots = packCards(["status", "details", "tools", cpu]);
    expect(slots.map((s) => [s.id, s.x, s.y, s.w])).toEqual([
      ["status", 0, 0, 4],
      ["details", 4, 0, 4],
      ["tools", 8, 0, 4],
      [cpu, 0, 212, 12],
    ]);
  });

  it("shows the default cards a host has, then extra tiles, not the hidden ones", () => {
    const slots = defaultOverview(noDocker);
    expect(ids(slots)).toEqual([
      ...DEFAULT_OVERVIEW.filter((id) => id !== "containers"),
      tunnels,
    ]);
    expect(ids(slots)).not.toContain(swap);
  });

  it("gives live tiles a small size and other tiles a bigger one", () => {
    expect(overviewCardSize(cpu)).toEqual({ w: 3, h: 180 });
    expect(overviewCardSize(swap)).toEqual({ w: 4, h: 300 });
    expect(overviewCardSize(tunnels)).toEqual({ w: 4, h: 300 });
  });

  it("round trips slots through the saved lines and drops bad ones", () => {
    const slots = defaultOverview(all);
    expect(decodeSlots(encodeSlots(slots))).toEqual(slots);
    expect(
      decodeSlots(["bad line", "notes|0|0|3|300", "notes|1|1|3|300"]),
    ).toEqual([{ id: "notes", x: 0, y: 0, w: 3, h: 300 }]);
    expect(decodeSlots(undefined)).toBeNull();
  });

  it("resolves to the default when nothing is saved", () => {
    const resolved = resolveOverview(undefined, "9", all);
    expect(resolved.isDefault).toBe(true);
    expect(resolved.own).toBe(false);
    expect(resolved.slots).toEqual(defaultOverview(all));
  });

  it("saves a change to the shared layout for every host", () => {
    const shown = defaultOverview(all).filter((s) => s.id !== "notes");
    const saved = saveOverview(undefined, "9", all, shown);
    expect(saved?.hosts).toBeUndefined();
    expect(ids(resolveOverview(saved, "9", all).slots)).not.toContain("notes");
    expect(ids(resolveOverview(saved, "10", all).slots)).toEqual(ids(shown));
  });

  it("keeps cards a host lacks when it saves the shared layout", () => {
    const shown = defaultOverview(noDocker).filter((s) => s.id !== "notes");
    const saved = saveOverview(undefined, "10", noDocker, shown);
    const other = resolveOverview(saved, "9", all);
    expect(ids(other.slots)).toContain("containers");
    expect(ids(other.slots)).not.toContain("notes");

    const again = saveOverview(saved, "10", noDocker, shown.slice(1));
    expect(ids(resolveOverview(again, "9", all).slots)).toContain("containers");
  });

  it("changes only that host when Only this host is on", () => {
    const shared = saveOverview(
      undefined,
      "9",
      all,
      defaultOverview(all).filter((s) => s.id !== "activity"),
    );
    const own = setOwnOverview(
      shared,
      "9",
      true,
      resolveOverview(shared, "9", all).slots,
    );
    expect(resolveOverview(own, "9", all).own).toBe(true);

    const saved = saveOverview(own, "9", all, [
      { id: "status", x: 0, y: 0, w: 12, h: 200 },
    ]);
    expect(ids(resolveOverview(saved, "9", all).slots)).toEqual(["status"]);
    expect(saved?.layout).toEqual(shared?.layout);
    expect(resolveOverview(saved, "10", all).own).toBe(false);
    expect(ids(resolveOverview(saved, "10", all).slots)).not.toContain(
      "activity",
    );
  });

  it("goes back to the shared layout when Only this host is turned off", () => {
    const own = setOwnOverview(undefined, "9", true, [
      { id: "status", x: 0, y: 0, w: 12, h: 200 },
    ]);
    const off = setOwnOverview(own, "9", false, []);
    expect(off).toBeUndefined();
    expect(resolveOverview(off, "9", all).isDefault).toBe(true);
  });

  it("resets a host's own layout to the default and keeps it own", () => {
    const own = setOwnOverview(undefined, "9", true, [
      { id: "status", x: 0, y: 0, w: 12, h: 200 },
    ]);
    const reset = resetOverview(own, "9", all);
    const resolved = resolveOverview(reset, "9", all);
    expect(resolved.own).toBe(true);
    expect(resolved.slots).toEqual(defaultOverview(all));
  });

  it("resets the shared layout and leaves other hosts' own layouts", () => {
    let saved = saveOverview(undefined, "9", all, [
      { id: "status", x: 0, y: 0, w: 12, h: 200 },
    ]);
    saved = setOwnOverview(saved, "10", true, [
      { id: "notes", x: 0, y: 0, w: 12, h: 300 },
    ]);
    const reset = resetOverview(saved, "9", all);
    expect(reset?.layout).toBeUndefined();
    expect(resolveOverview(reset, "9", all).isDefault).toBe(true);
    expect(ids(resolveOverview(reset, "10", all).slots)).toEqual(["notes"]);
    expect(
      resetOverview({ layout: ["status|0|0|12|200"] }, "9", all),
    ).toBeUndefined();
  });
});
