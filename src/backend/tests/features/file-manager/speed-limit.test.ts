import { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  limitFromSetting,
  SpeedLimits,
  transferIdOf,
  type Flow,
} from "../../../features/file-manager/speed-limit.js";

const KB = 1024;
const MB = 1024 * KB;

let limits: SpeedLimits;
let setting: number;

beforeEach(() => {
  vi.useFakeTimers();
  setting = 0;
  limits = new SpeedLimits();
  limits.setSource(async () => setting);
});
afterEach(() => vi.useRealTimers());

/** Takes as much as it gets until told to stop. */
function pump(flow: Flow, piece = 64 * KB) {
  const state = { bytes: 0, running: true };
  void (async () => {
    while (state.running) {
      await flow.take(piece, () => state.running);
      if (!state.running) return;
      state.bytes += piece;
      if (state.bytes > 1024 * MB) return;
    }
  })();
  return state;
}

const seconds = (n: number) => vi.advanceTimersByTimeAsync(n * 1000);
const near = (value: number, expected: number) => {
  expect(value).toBeGreaterThan(expected * 0.9);
  expect(value).toBeLessThan(expected * 1.1);
};

describe("speed limits", () => {
  it("holds nothing back without a limit", async () => {
    const flow = limits.flow("u");
    expect(await flow.limited()).toBe(false);
    expect(flow.take(100 * MB)).toBeUndefined();
  });

  it.each([100 * KB, MB, 20 * MB])(
    "keeps to %i bytes a second",
    async (rate) => {
      setting = rate;
      const flow = limits.flow("u");
      expect(await flow.limited()).toBe(true);
      const got = pump(flow);
      await seconds(10);
      got.running = false;
      near(got.bytes, rate * 10);
    },
  );

  it("stays even from second to second", async () => {
    setting = 2 * MB;
    const got = pump(limits.flow("u"));
    await seconds(1);
    for (let n = 0; n < 5; n++) {
      const before = got.bytes;
      await seconds(1);
      near(got.bytes - before, 2 * MB);
    }
    got.running = false;
  });

  it("shares one speed fairly, whatever the piece size", async () => {
    setting = 3 * MB;
    const all = [16 * KB, 64 * KB, 256 * KB].map((piece) =>
      pump(limits.flow("u"), piece),
    );
    await seconds(10);
    for (const got of all) near(got.bytes, 10 * MB);
    all[0].running = false;
    const before = all[1].bytes;
    await seconds(10);
    near(all[1].bytes - before, 15 * MB);
    for (const got of all) got.running = false;
  });

  it("does not let a late transfer catch up on what it missed", async () => {
    setting = 2 * MB;
    const early = pump(limits.flow("u"));
    await seconds(10);
    const before = early.bytes;
    const late = pump(limits.flow("u"));
    await seconds(5);
    near(late.bytes, 5 * MB);
    near(early.bytes - before, 5 * MB);
    early.running = false;
    late.running = false;
  });

  it("keeps users apart", async () => {
    setting = MB;
    const a = pump(limits.flow("a"));
    const b = pump(limits.flow("b"));
    await seconds(10);
    near(a.bytes, 10 * MB);
    near(b.bytes, 10 * MB);
    a.running = false;
    b.running = false;
  });

  it("gives one transfer its own speed while it runs", async () => {
    setting = MB;
    const own = pump(limits.flow("u", "transfer-1"));
    const other = pump(limits.flow("u", "transfer-2"));
    await seconds(4);
    limits.set("u", "transfer-1", 5 * MB);
    await seconds(1);
    let before = own.bytes;
    let otherBefore = other.bytes;
    await seconds(5);
    near(own.bytes - before, 25 * MB);
    // The other one has the shared speed for itself now.
    near(other.bytes - otherBefore, 5 * MB);
    limits.set("u", "transfer-1", null);
    await seconds(1);
    before = own.bytes;
    otherBefore = other.bytes;
    await seconds(6);
    near(own.bytes - before, 3 * MB);
    near(other.bytes - otherBefore, 3 * MB);
    own.running = false;
    other.running = false;
  });

  it("lifts the limit for one transfer", async () => {
    setting = MB;
    limits.set("u", "transfer-1", 0);
    const flow = limits.flow("u", "transfer-1");
    expect(await flow.limited()).toBe(false);
    expect(flow.take(50 * MB)).toBeUndefined();
  });

  it("follows a changed setting while work runs", async () => {
    setting = MB;
    const got = pump(limits.flow("u"));
    await seconds(5);
    setting = 4 * MB;
    await seconds(7);
    const before = got.bytes;
    await seconds(5);
    near(got.bytes - before, 20 * MB);
    got.running = false;
  });

  it("lets everything go when the limit is taken away", async () => {
    setting = 100 * KB;
    const flow = limits.flow("u");
    await flow.limited();
    void flow.take(10 * MB);
    let went = false;
    void flow.take(MB)!.then(() => (went = true));
    await seconds(6);
    expect(went).toBe(false);
    setting = 0;
    void flow.take(1);
    await seconds(1);
    expect(went).toBe(true);
    expect(flow.take(MB)).toBeUndefined();
  });

  it("does not spend the line on a stopped transfer", async () => {
    setting = MB;
    const flow = limits.flow("u");
    await flow.limited();
    void flow.take(MB);
    for (let n = 0; n < 100; n++) void flow.take(MB, () => false);
    let went = false;
    void flow.take(KB)!.then(() => (went = true));
    await seconds(1.5);
    expect(went).toBe(true);
  });

  it("keeps the default when the setting can't be read", async () => {
    limits.setSource(async () => {
      throw new Error("no database");
    });
    expect(await limits.flow("u").limited()).toBe(false);
  });
});

describe("streams", () => {
  it("passes every byte on", async () => {
    setting = 4 * MB;
    const data = Buffer.alloc(3 * MB, "abcdefg");
    const flow = limits.flow("u");
    const out = buffer(
      flow.through(Readable.from([data.subarray(0, 100), data.subarray(100)])),
    );
    await seconds(2);
    expect((await out).equals(data)).toBe(true);
  });

  it("fails when the source is cut off", async () => {
    const source = new Readable({ read() {} });
    const body = limits.flow("u").through(source);
    const out = buffer(body);
    source.push("some");
    const failed = expect(out).rejects.toThrow();
    source.destroy();
    await seconds(1);
    await failed;
  });

  it("throws the rest away once nobody wants it", async () => {
    let left = 100;
    const source = new Readable({
      read() {
        this.push(left-- > 0 ? Buffer.alloc(64 * KB) : null);
      },
    });
    const body = limits.flow("u").through(source);
    body.on("error", () => {});
    body.destroy();
    await seconds(1);
    expect(source.readableEnded).toBe(true);
  });
});

it("reads the setting in MB a second", () => {
  expect(limitFromSetting(0)).toBe(0);
  expect(limitFromSetting(undefined)).toBe(0);
  expect(limitFromSetting(-1)).toBe(0);
  expect(limitFromSetting("x")).toBe(0);
  expect(limitFromSetting(2.5)).toBe(2.5 * MB);
  expect(limitFromSetting(0.000001)).toBe(10 * KB);
});

it("only takes plain transfer ids", () => {
  expect(transferIdOf("abcdefgh-1")).toBe("abcdefgh-1");
  for (const bad of [
    "",
    "short",
    "a b c d e f",
    "x".repeat(65),
    5,
    ["abcdefgh"],
  ])
    expect(transferIdOf(bad)).toBeUndefined();
});
