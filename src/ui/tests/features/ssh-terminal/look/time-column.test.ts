import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Terminal } from "@xterm/xterm";
import {
  MAX_TIMES,
  TimeColumn,
} from "@/features/ssh-terminal/look/time-column";
import { syncTimeColumn } from "@/features/ssh-terminal/terminal/session/time-setting";
import { DEFAULT_APPEARANCE } from "../../../../../types/ssh-terminal/terminal-settings";
import { formatTime } from "@/lib/format";
import { fixture } from "../terminal/session-fixture";

const START = new Date(2026, 0, 1, 14, 5, 7).getTime();
let now = START;

beforeEach(() => {
  now = START;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  // jsdom has no canvas, and says so on every call.
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});
afterEach(() => vi.restoreAllMocks());

const at = (second: number) =>
  formatTime(new Date(START + second * 1000), { seconds: true });

const written = (term: Terminal) =>
  new Promise<void>((resolve) => term.write("", resolve));

/** An unopened xterm with a stand in for the screen the column sits in. */
function open(options: { rows?: number; scrollback?: number } = {}) {
  const term = new Terminal({ cols: 40, rows: 6, ...options });
  const element = document.createElement("div");
  element.innerHTML = '<div class="xterm-screen"></div>';
  Object.defineProperty(term, "element", { value: element });
  const onWidth = vi.fn();
  const times = new TimeColumn(term, onWidth);
  const column = element.querySelector<HTMLElement>(".tmx-time-column")!;
  async function output(data: string, second = 0) {
    now = START + second * 1000;
    times.beforeWrite(data);
    term.write(data);
    await written(term);
  }
  const shown = () => {
    times.remeasure();
    return [...column.children].map((row) => row.textContent);
  };
  const text = () =>
    Array.from({ length: term.buffer.active.length }, (_, row) =>
      term.buffer.active.getLine(row)!.translateToString(true),
    );
  return { term, times, column, onWidth, output, shown, text };
}

describe("times beside the output", () => {
  it("are off until asked for", () => {
    expect(DEFAULT_APPEARANCE.showTimes).toBe(false);
    const { session } = fixture();
    syncTimeColumn(session);
    expect(session.times).toBeNull();
    session.env = {
      ...session.env,
      config: { ...session.env.config, showTimes: true },
    };
    syncTimeColumn(session);
    expect(session.times?.width).toBeGreaterThan(0);
    session.env = {
      ...session.env,
      config: { ...session.env.config, showTimes: false },
    };
    syncTimeColumn(session);
    expect(session.times).toBeNull();
  });

  it("stand on the first line of each new second only", async () => {
    const t = open();
    await t.output("one\r\n");
    await t.output("two\r\n");
    await t.output("three\r\n", 1);
    expect(t.shown()).toEqual([at(0), "", at(1), "", "", ""]);
  });

  it("are drawn, never written into the text", async () => {
    const t = open();
    await t.output("one\r\ntwo");
    expect(t.text().slice(0, 2)).toEqual(["one", "two"]);
    expect(t.column.getAttribute("aria-hidden")).toBe("true");
  });

  it("wait for the next line when output continues one", async () => {
    const t = open();
    await t.output("$ ");
    await t.output("ls", 5);
    expect(t.shown().slice(0, 2)).toEqual([at(0), ""]);
    await t.output("\r\nfile\r\n", 9);
    expect(t.shown().slice(0, 2)).toEqual([at(0), at(9)]);
  });

  it("skip the line a line break leaves behind", async () => {
    const t = open();
    await t.output("\r\nlate", 3);
    expect(t.shown().slice(0, 2)).toEqual(["", at(3)]);
  });

  it("hide while a full screen program runs", async () => {
    const t = open();
    await t.output("$ vim\r\n");
    await t.output("\x1b[?1049h~\r\n~\r\n", 1);
    t.shown();
    expect(t.column.style.visibility).toBe("hidden");
    await t.output("\x1b[?1049l", 2);
    await written(t.term);
    await t.output("$ ", 2);
    // The line vim left empty takes the time of its next prompt.
    expect(t.shown().slice(0, 2)).toEqual([at(0), at(2)]);
    expect(t.column.style.visibility).toBe("");
  });

  it("give output drawn again none", async () => {
    const t = open();
    await t.output("$ ");
    await t.output("sleep", 1);
    t.times.beforeReplay();
    t.term.write("\r\nold\r\nolder\r\n");
    await written(t.term);
    expect(t.shown().filter(Boolean)).toEqual([at(0)]);
  });

  it("go with the scrollback and with a cleared screen", async () => {
    const t = open({ rows: 3, scrollback: 2 });
    for (let i = 0; i < 10; i++) await t.output(`line ${i}\r\n`, i);
    // Five lines are left, the last of them the cursor's empty one.
    expect(t.shown()).toEqual([at(7), at(8), at(9)].slice(-2).concat(""));
    await t.output("\x1b[H\x1b[2J", 20);
    expect(t.shown()).toEqual(["", "", ""]);
    await t.output("new\r\n", 21);
    t.times.clear();
    expect(t.shown()).toEqual(["", "", ""]);
  });

  it("come back for the prompt after the screen is wiped", async () => {
    const t = open();
    await t.output("$ clear\r\n");
    await t.output("\x1b[H\x1b[2J", 1);
    await t.output("$ ", 1);
    expect(t.shown()[0]).toBe(at(1));
  });

  it("follow the lines when the terminal is resized", async () => {
    const t = open();
    await t.output(`${"x".repeat(30)}\r\n`);
    await t.output("next\r\n", 1);
    t.term.resize(20, 6);
    expect(t.shown().slice(0, 3)).toEqual([at(0), "", at(1)]);
  });

  it("stop counting at a cap, dropping the oldest", async () => {
    const t = open({ rows: 4, scrollback: MAX_TIMES * 2 });
    for (let i = 0; i < MAX_TIMES + 5; i++) await t.output("x\r\n", i);
    t.term.scrollToTop();
    expect(t.shown()).toEqual(["", "", "", ""]);
    t.term.scrollToLine(5);
    expect(t.shown()[0]).toBe(at(5));
  });

  it("make room, and give it back when turned off", () => {
    const t = open();
    expect(t.times.width).toBeGreaterThan(0);
    t.term.options.fontSize = 30;
    t.times.remeasure();
    expect(t.onWidth).toHaveBeenCalled();
    t.times.offset(12);
    // The marks' room and a gap.
    expect(t.column.style.marginInlineEnd).toBe("18px");
    t.times.dispose();
    expect(t.column.isConnected).toBe(false);
    expect(t.column.parentElement).toBeNull();
  });
});

describe("times in a session", () => {
  it("come with live output only, and stay out of what is saved", async () => {
    const f = fixture();
    const element = document.createElement("div");
    element.innerHTML = '<div class="xterm-screen"></div>';
    Object.defineProperty(f.term, "element", { value: element });
    f.session.env = {
      ...f.session.env,
      config: { ...f.session.env.config, showTimes: true },
    };
    syncTimeColumn(f.session);
    const times = f.session.times!;
    const beforeWrite = vi.spyOn(times, "beforeWrite");
    const beforeReplay = vi.spyOn(times, "beforeReplay");
    f.message("data", { data: "old\r\n", replay: true });
    f.message("data", { data: "live\r\n" });
    await written(f.term);
    expect(beforeReplay).toHaveBeenCalledTimes(1);
    expect(beforeWrite).toHaveBeenCalledWith("live\r\n");
    expect(f.session.handle.readBufferLines().join("\n")).not.toMatch(/\d:\d/);
    times.remeasure();
    const rows = [...element.querySelectorAll(".tmx-time-column > div")];
    expect(rows[0].textContent).toBe("");
    expect(rows[1].textContent).toBe(at(0));
    f.session.handle.resetDisplay();
    times.remeasure();
    expect(element.textContent).toBe("");
  });
});
