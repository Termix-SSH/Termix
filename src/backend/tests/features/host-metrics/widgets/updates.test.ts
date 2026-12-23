import { describe, expect, it, vi } from "vitest";
import {
  newerKernelInstalled,
  readUpdates,
  SavedUpdates,
} from "../../../../features/host-metrics/widgets/updates.js";

const now = new Date("2026-12-23T12:00:00Z");

describe("newerKernelInstalled", () => {
  it("compares builds of the same kernel only", () => {
    expect(
      newerKernelInstalled("6.1.0-9-amd64", [
        "6.1.0-9-amd64",
        "6.1.0-13-amd64",
      ]),
    ).toBe(true);
    expect(newerKernelInstalled("6.1.0-13-amd64", ["6.1.0-9-amd64"])).toBe(
      false,
    );
    expect(
      newerKernelInstalled("6.1.0-9-amd64", ["6.12.0-1-cloud-amd64"]),
    ).toBe(false);
  });
});

describe("readUpdates", () => {
  it("counts what waits and sees each sign of a needed restart", () => {
    expect(readUpdates("pending=12\nsecurity=3\nflag=1", "6.1", now)).toEqual({
      pending: 12,
      security: 3,
      rebootNeeded: true,
      checkedAt: now.toISOString(),
    });
    expect(readUpdates("restarting=1", "", now).rebootNeeded).toBe(true);
    expect(readUpdates("restarting=0", "", now).rebootNeeded).toBe(false);
    expect(readUpdates("ksta=3", "", now).rebootNeeded).toBe(true);
    expect(readUpdates("ksta=1", "", now).rebootNeeded).toBe(false);
    expect(
      readUpdates("kernel=6.1.0-9\nkernel=6.1.0-10", "6.1.0-9", now)
        .rebootNeeded,
    ).toBe(true);
  });

  it("says nothing when the host can't tell", () => {
    expect(readUpdates("", "6.1", now)).toMatchObject({
      pending: null,
      security: null,
      rebootNeeded: null,
    });
    expect(readUpdates("pending=x", "6.1", now).pending).toBeNull();
  });
});

describe("SavedUpdates", () => {
  const status = (checkedAt: string) => ({
    pending: 1,
    security: 0,
    rebootNeeded: false,
    checkedAt,
  });
  const kv = (saved: unknown = null) => ({
    get: vi.fn(async () => saved),
    set: vi.fn(async () => {}),
  });

  it("writes only after a change", async () => {
    const store = kv({ 7: status("a") });
    const updates = new SavedUpdates(store as never);
    expect((await updates.all()).get(7)?.pending).toBe(1);
    await updates.save();
    expect(store.set).not.toHaveBeenCalled();

    await updates.set(8, status("b"));
    await updates.delete(7);
    await updates.save();
    await updates.save();
    expect(store.set).toHaveBeenCalledTimes(1);
    expect(store.set).toHaveBeenCalledWith("updates", { 8: status("b") });
    expect(store.get).toHaveBeenCalledTimes(1);
  });

  it("keeps the newest when there are very many hosts", async () => {
    const store = kv();
    const updates = new SavedUpdates(store as never);
    for (let id = 1; id <= 2001; id++)
      await updates.set(id, status(String(id).padStart(5, "0")));
    await updates.save();
    const [, saved] = store.set.mock.calls[0] as unknown as [string, object];
    expect(Object.keys(saved)).toHaveLength(2000);
    expect(saved).not.toHaveProperty("1");
  });
});
