import { describe, expect, it } from "vitest";
import { coalesce, MAX_RUNNING, withLimits } from "../../operations/limits.js";

/** Runs that only end when told to. */
function held() {
  const started: string[] = [];
  const ends: Array<() => void> = [];
  const start = (
    name: string,
    options: { hostId?: number; exclusive?: boolean },
  ) =>
    withLimits(options, async () => {
      started.push(name);
      await new Promise<void>((resolve) => ends.push(resolve));
    });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  return { started, ends, start, settle };
}

describe("run limits", () => {
  it("runs three things on one host at once", async () => {
    const { started, ends, start, settle } = held();
    const runs = ["a", "b", "c", "d"].map((name) => start(name, { hostId: 1 }));
    await settle();
    expect(started).toEqual(["a", "b", "c"]);
    ends.shift()!();
    await settle();
    expect(started).toEqual(["a", "b", "c", "d"]);
    for (const end of ends) end();
    await Promise.all(runs);
  });

  it("runs exclusive work on a host one at a time", async () => {
    const { started, ends, start, settle } = held();
    const runs = [
      start("a", { hostId: 1, exclusive: true }),
      start("b", { hostId: 1, exclusive: true }),
      start("other host", { hostId: 2, exclusive: true }),
    ];
    await settle();
    expect(started).toEqual(["a", "other host"]);
    for (const end of ends.splice(0)) end();
    await settle();
    expect(started).toContain("b");
    for (const end of ends) end();
    await Promise.all(runs);
  });

  it("gives the slot back when the work fails", async () => {
    for (let i = 0; i < MAX_RUNNING + 1; i++) {
      await expect(
        withLimits({ hostId: 1 }, async () => {
          throw new Error("no");
        }),
      ).rejects.toThrow("no");
    }
    expect(await withLimits({ hostId: 1 }, async () => "ran")).toBe("ran");
  });

  it("shares one running read between callers", async () => {
    let calls = 0;
    const read = () => coalesce("key", async () => ++calls);
    expect(await Promise.all([read(), read()])).toEqual([1, 1]);
    expect(await read()).toBe(2);
  });
});
