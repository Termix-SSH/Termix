import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  Playback,
  type Stage,
} from "@/features/session-recording/player/playback";
import {
  parseTerminal,
  type Frame,
  type TerminalEvent,
} from "@/features/session-recording/player/frames";
import type { SeekPoint } from "@/types/session-recording/api";
import { cast, sourceOf } from "../sample";

/** Remembers what is on the screen, the way a terminal would. */
class FakeStage implements Stage<TerminalEvent> {
  shown = "";
  applied = 0;
  loads = 0;
  resets = 0;
  waiting = false;
  destroyed = false;
  constructor(readonly saveEvery = 1e9) {}
  apply({ data }: Frame<TerminalEvent>) {
    this.applied++;
    if (data.type === "output") this.shown += data.text;
  }
  busy = () => this.waiting;
  settle = async () => {
    this.waiting = false;
  };
  reset() {
    this.resets++;
    this.shown = "";
  }
  save = async () => ({ size: this.shown.length, state: this.shown });
  async load(state: unknown) {
    this.loads++;
    this.shown = state as string;
  }
  destroy() {
    this.destroyed = true;
  }
}

let now = 0;
let frames: Array<(at: number) => void> = [];
/** One animation frame later. */
const tick = async (ms = 100) => {
  now += ms;
  const waiting = frames;
  frames = [];
  for (const run of waiting) run(now);
  await new Promise((resolve) => setTimeout(resolve));
};

beforeEach(() => {
  now = 0;
  frames = [];
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("requestAnimationFrame", (run: (at: number) => void) =>
    frames.push(run),
  );
  vi.stubGlobal("cancelAnimationFrame", () => {
    frames = [];
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const LETTERS = cast(
  ...[..."abcdefgh"].map((c, i) => [i, "o", c] as [number, string, string]),
);

function open(
  file = LETTERS,
  options: {
    stage?: FakeStage;
    durationMs?: number;
    points?: SeekPoint[];
    skipIdle?: boolean;
  } = {},
) {
  const stage = options.stage ?? new FakeStage();
  const playback = new Playback(
    sourceOf(file),
    {
      startMs: 0,
      durationMs: options.durationMs ?? 8000,
      sizeBytes: file.length,
      points: options.points ?? [],
    },
    parseTerminal,
    stage,
    { skipIdle: options.skipIdle },
  );
  return { stage, playback };
}

describe("playing a recording", () => {
  it("draws what happened up to now, at the chosen speed", async () => {
    const { stage, playback } = open();
    await playback.seek(0);
    expect(stage.shown).toBe("a");
    playback.play();
    for (let i = 0; i < 10; i++) await tick();
    expect(stage.shown).toBe("ab");
    playback.setSpeed(4);
    for (let i = 0; i < 5; i++) await tick();
    expect(stage.shown).toBe("abcd");
    playback.pause();
    await tick();
    expect(stage.shown).toBe("abcd");
    expect(playback.getState().playing).toBe(false);
  });

  it("ends at the full length and starts over from there", async () => {
    const { stage, playback } = open();
    await playback.seek(6900);
    playback.toggle();
    for (let i = 0; i < 12; i++) await tick();
    expect(playback.getState()).toMatchObject({
      ended: true,
      playing: false,
      position: 8000,
    });
    playback.toggle();
    await vi.waitFor(() => expect(stage.shown).toBe("a"));
    expect(playback.getState()).toMatchObject({ ended: false, playing: true });
  });

  it("skips over time in which nothing happens, when asked", async () => {
    const quiet = cast([0, "o", "a"], [600, "o", "b"]);
    const { stage, playback } = open(quiet, {
      durationMs: 900_000,
      skipIdle: true,
    });
    await playback.seek(0);
    playback.play();
    for (let i = 0; i < 20; i++) await tick();
    expect(stage.shown).toBe("ab");
    // Nothing follows, so the rest is skipped as well.
    for (let i = 0; i < 20; i++) await tick();
    expect(playback.getState().ended).toBe(true);

    const slow = open(quiet, { durationMs: 900_000 });
    await slow.playback.seek(0);
    slow.playback.play();
    for (let i = 0; i < 40; i++) await tick();
    expect(slow.stage.shown).toBe("a");
    slow.playback.setSkipIdle(true);
    for (let i = 0; i < 10; i++) await tick();
    expect(slow.stage.shown).toBe("ab");
  });

  it("waits for a screen that can't keep up", async () => {
    const { stage, playback } = open();
    await playback.seek(0);
    playback.play();
    stage.waiting = true;
    for (let i = 0; i < 20; i++) await tick();
    expect(stage.shown).toBe("a");
    expect(playback.getState().position).toBeLessThanOrEqual(1000);
    stage.waiting = false;
    await tick();
    expect(stage.shown).toBe("ab");
  });
});

describe("going to a time", () => {
  it("draws on from here going forward, and starts over going back", async () => {
    const { stage, playback } = open();
    await playback.seek(3500);
    expect(stage.shown).toBe("abcd");
    expect(stage.resets).toBe(0);
    await playback.seek(1500);
    expect(stage.shown).toBe("ab");
    expect(stage.resets).toBe(1);
    await playback.seek(99_999);
    expect(playback.getState().position).toBe(8000);
    expect(stage.shown).toBe("abcdefgh");
  });

  it("goes back to a saved screen instead of the start", async () => {
    const stage = new FakeStage(20);
    const { playback } = open(LETTERS, { stage });
    await playback.seek(7000);
    stage.applied = 0;
    await playback.seek(5500);
    expect(stage.shown).toBe("abcdef");
    expect(stage.loads).toBe(1);
    expect(stage.applied).toBeLessThan(4);
  });

  it("starts from a place marked in the file, with what it needs", async () => {
    const lines = LETTERS.split("\n").map((line) => line.length + 1);
    const until = (count: number) =>
      lines.slice(0, count).reduce((sum, length) => sum + length, 0);
    const { stage, playback } = open(LETTERS, {
      points: [{ at: 5000, offset: until(6), before: [[until(1), until(2)]] }],
    });
    await playback.seek(6000);
    // "a" is said once at the start, then it goes on from the mark.
    expect(stage.shown).toBe("afg");
  });

  it("ends up at the newest of several times", async () => {
    const { stage, playback } = open();
    void playback.seek(7000);
    void playback.seek(2000);
    await playback.seek(4000);
    expect(stage.shown).toBe("abcde");
    expect(playback.getState()).toMatchObject({
      position: 4000,
      seeking: false,
    });
  });
});

it("stops and says so when the recording can't be read", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const stage = new FakeStage();
  const heard = vi.fn();
  const playback = new Playback(
    { size: 10, read: () => Promise.reject(new Error("gone")) },
    { startMs: 0, durationMs: 10, sizeBytes: 10, points: [] },
    parseTerminal,
    stage,
  );
  const stop = playback.subscribe(heard);
  await playback.seek(5);
  expect(playback.getState()).toMatchObject({ failed: true, playing: false });
  expect(heard).toHaveBeenCalled();
  stop();
  playback.close();
  expect(stage.destroyed).toBe(true);
  await playback.seek(1);
  playback.play();
  expect(playback.getState().playing).toBe(false);
});
