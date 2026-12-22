import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/ssh-terminal/terminal/terminal-renderers", () => ({
  loadRendererAddons: vi.fn(),
}));

import { TerminalStage } from "@/features/session-recording/player/terminal-stage";
import type { TerminalEvent } from "@/features/session-recording/player/frames";

let stage: TerminalStage;
beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  const parent = document.createElement("div");
  document.body.append(parent);
  stage = new TerminalStage(parent, { fontSize: 14 });
});
afterEach(() => {
  stage.destroy();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const draw = async (...events: TerminalEvent[]) => {
  for (const data of events) {
    stage.apply({ at: 0, end: 0, active: true, data });
  }
  await stage.settle();
};
const text = (value: string): TerminalEvent => ({
  type: "output",
  text: value,
});

describe("the terminal a recording plays on", () => {
  it("takes the recorded size, in line with the text", async () => {
    await draw(text("hello"), { type: "size", cols: 100, rows: 30 });
    expect([stage.terminal.cols, stage.terminal.rows]).toEqual([100, 30]);
    expect(stage.copyText()).toBe("hello");
    await draw({ type: "size", cols: 90_000, rows: 90_000 });
    expect([stage.terminal.cols, stage.terminal.rows]).toEqual([1000, 500]);
  });

  it("brings a saved screen back, with its scroll region and cursor", async () => {
    await draw(
      { type: "size", cols: 40, rows: 10 },
      text("\x1b[?25l\x1b[2;5r\x1b[3;1H\x1b[31mred"),
    );
    const saved = (await stage.save())!;
    expect(saved.size).toBeGreaterThan(0);
    stage.reset();
    await draw({ type: "size", cols: 80, rows: 24 }, text("other"));
    await stage.load(saved.state);
    expect(stage.copyText()).toBe("\n\nred");
    expect(stage.terminal.cols).toBe(40);
    // The region still scrolls, and the cursor goes on where it was.
    await draw(text("!"));
    expect(stage.copyText()).toBe("\n\nred!");
    expect((await stage.save())!.state).toMatchObject({
      data: expect.stringContaining("\x1b[2;5r"),
    });
  });

  it("does not save in the middle of something", async () => {
    await draw(text("a\x1b["));
    expect(await stage.save()).toBeNull();
    await draw(text("m\x1b(0"));
    expect(await stage.save()).toBeNull();
    await draw(text("\x1b(B"));
    expect(await stage.save()).not.toBeNull();
  });

  it("says when too much is waiting", async () => {
    expect(stage.busy()).toBe(false);
    stage.apply({
      at: 0,
      end: 0,
      active: true,
      data: text("x".repeat(600_000)),
    });
    expect(stage.busy()).toBe(true);
    await stage.settle();
    expect(stage.busy()).toBe(false);
  });

  it("marks a match, copies the selection, and takes a new look", async () => {
    await draw(text("one two"));
    stage.highlight("two");
    expect(stage.copyText()).toBe("two");
    stage.highlight("");
    expect(stage.copyText()).toBe("one two");
    stage.setLook({ fontSize: 20, theme: { background: "#fff" } });
    expect(stage.terminal.options.theme).toEqual({ background: "#fff" });
  });

  it("shrinks the text to fit, and only enlarges it in full window", () => {
    // jsdom has no layout, so a letter is a bit over half its size here.
    const core = (
      stage.terminal as unknown as {
        _core: { _renderService: { dimensions: unknown } };
      }
    )._core;
    Object.defineProperty(core._renderService, "dimensions", {
      configurable: true,
      get: () => {
        const size = stage.terminal.options.fontSize!;
        return {
          css: { cell: { width: Math.ceil(size * 0.6), height: size + 2 } },
        };
      },
    });
    stage.fit(400, 400, false);
    const small = stage.terminal.options.fontSize!;
    expect(small).toBeLessThan(14);
    expect(Math.ceil(small * 0.6) * 80).toBeLessThanOrEqual(400);
    stage.fit(4000, 4000, false);
    expect(stage.terminal.options.fontSize).toBe(14);
    stage.fit(4000, 4000, true);
    expect(stage.terminal.options.fontSize).toBeGreaterThan(14);
    stage.fit(0, 0, false);
    expect(stage.terminal.options.fontSize).toBeGreaterThan(14);
  });
});
