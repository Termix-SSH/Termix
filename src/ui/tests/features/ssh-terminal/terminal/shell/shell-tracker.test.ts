import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Terminal } from "@xterm/xterm";
import { MAX_MARKS } from "../../../../../features/ssh-terminal/terminal/shell/command-marks";
import { ShellTracker } from "../../../../../features/ssh-terminal/terminal/shell/shell-tracker";

const A = "\x1b]133;A\x07";
const C = "\x1b]133;C\x07";
const D = (code: number | string = 0) => `\x1b]133;D;${code}\x07`;
const cwd = (path: string, host = "web") => `\x1b]7;file://${host}${path}\x07`;

let now = 0;
let term: Terminal;
let tracker: ShellTracker;
const told = {
  hostNames: () => ["10.0.0.7", "Web One"],
  onFirstMark: vi.fn(),
  onCommandEnd: vi.fn(),
  onMessage: vi.fn(),
  onMark: vi.fn(),
  label: () => "label",
  now: () => now,
};

const write = (data: string) =>
  new Promise<void>((resolve) => term.write(data, resolve));

/** One command as a hooked shell shows it. */
const run = (command: string, output: string, code: number | string = 0) =>
  `$ ${command}\r\n${C}${output}${D(code)}${A}`;

beforeEach(() => {
  vi.clearAllMocks();
  now = 1_000;
  term = new Terminal({
    cols: 20,
    rows: 6,
    scrollback: 50,
    allowProposedApi: true,
  });
  tracker = new ShellTracker(term, told);
});
afterEach(() => {
  tracker.dispose();
  term.dispose();
});

describe("commands", () => {
  it("knows what the last command printed and how it ended", async () => {
    await write(A + run("ls", "one\r\ntwo\r\n") + run("false", "bad\r\n", 3));
    const last = tracker.marks.last()!;
    expect(last.exit).toBe(3);
    expect(tracker.marks.text(last)).toBe("bad");
    const select = vi.spyOn(term, "selectLines").mockReturnValue();
    tracker.marks.select(last);
    expect(select).toHaveBeenCalledWith(4, 4);
  });

  it("joins wrapped lines and keeps a last line without a break", async () => {
    await write(A + run("x", `${"a".repeat(45)}\r\nno break`));
    expect(tracker.marks.text(tracker.marks.last()!)).toBe(
      `${"a".repeat(45)}\nno break`,
    );
  });

  it("gives nothing for a command that printed nothing", async () => {
    await write(A + run("true", ""));
    expect(tracker.marks.text(tracker.marks.last()!)).toBe("");
  });

  it("tells about the end of a command with its run time", async () => {
    await write(`${A}$ sleep\r\n${C}`);
    now += 31_000;
    await write(D(2) + A);
    expect(told.onCommandEnd).toHaveBeenCalledExactlyOnceWith({
      exit: 2,
      ms: 31_000,
    });
  });

  it("ignores an end without a start, and an empty Enter", async () => {
    await write(D() + A + `$ \r\n` + D(130) + A + "$ ");
    expect(tracker.marks.has()).toBe(false);
    expect(told.onCommandEnd).not.toHaveBeenCalled();
  });

  it("reads VS Code's form of the marks", async () => {
    await write(
      "\x1b]633;A\x07$ ls\r\n\x1b]633;E;ls;n\x07\x1b]633;C\x07x\r\n\x1b]633;D;1\x07",
    );
    expect(tracker.marks.last()).toMatchObject({ exit: 1 });
  });

  it("jumps back and forth between commands", async () => {
    for (let i = 0; i < 10; i++) await write(A + run(`c${i}`, "x\r\n"));
    const top = () => term.buffer.active.viewportY;
    const bottom = top();
    expect(tracker.marks.jump(-1)).toBe(true);
    for (let i = 0; i < 4; i++) tracker.marks.jump(-1);
    const fifth = top();
    expect(fifth).toBeLessThan(bottom);
    tracker.marks.jump(-1);
    expect(top()).toBe(fifth - 2);
    tracker.marks.jump(1);
    expect(top()).toBe(fifth);
    for (let i = 0; i < 10; i++) tracker.marks.jump(1);
    expect(top()).toBe(bottom);
    // Typing starts from the bottom again.
    tracker.marks.jump(-1);
    tracker.noteInput("x");
    tracker.marks.jump(-1);
    expect(top()).toBe(bottom);
  });

  it("does not jump with no commands or in a full screen program", async () => {
    expect(tracker.marks.jump(-1)).toBe(false);
    await write(A + run("ls", "x\r\n") + "\x1b[?1049h");
    expect(tracker.marks.jump(-1)).toBe(false);
  });

  it("keeps its marks on their lines after a resize", async () => {
    await write(A + run("ls", "one\r\ntwo\r\n") + run("pwd", "/srv\r\n"));
    term.resize(9, 10);
    expect(tracker.marks.text(tracker.marks.last()!)).toBe("/srv");
  });

  it("drops marks with the scrollback", async () => {
    await write(A + run("old", "x\r\n"));
    await write("line\r\n".repeat(100));
    expect(tracker.marks.has()).toBe(false);
  });

  it("drops marks when the screen is cleared", async () => {
    await write(A + run("ls", "x\r\n"));
    await write(`$ clear\r\n${C}\x1b[H\x1b[2J\x1b[3J${D()}${A}$ `);
    expect(tracker.marks.has()).toBe(false);
    await write(`ls\r\n${C}new\r\n${D()}${A}`);
    expect(tracker.marks.text(tracker.marks.last()!)).toBe("new");
  });

  it("still marks after the terminal itself is cleared", async () => {
    await write(A + run("ls", "x\r\n") + "$ ");
    term.clear();
    await write(`ls\r\n${C}new\r\n${D()}${A}`);
    expect(tracker.marks.text(tracker.marks.last()!)).toBe("new");
  });

  it("never holds more than its limit", async () => {
    tracker.dispose();
    term.options.scrollback = 5000;
    tracker = new ShellTracker(term, told);
    await write((A + run("a", "")).repeat(MAX_MARKS + 50));
    let count = 0;
    while (tracker.marks.last()) {
      tracker.marks.last()!.prompt.dispose();
      count++;
    }
    expect(count).toBe(MAX_MARKS);
  });

  it("makes room at the first mark, once", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const done = write(A + run("a", "") + run("b", ""));
    vi.runAllTimers();
    await done;
    vi.runAllTimers();
    vi.useRealTimers();
    expect(told.onFirstMark).toHaveBeenCalledTimes(1);
    expect(tracker.marked).toBe(true);
  });
});

describe("the mark beside a command", () => {
  function withElement() {
    const element = document.createElement("div");
    element.className = "xterm-decoration";
    let render = (_el: HTMLElement) => {};
    vi.spyOn(term, "registerDecoration").mockImplementation(
      () =>
        ({
          element,
          onRender: (listener: typeof render) => {
            render = listener;
          },
          dispose: () => element.remove(),
        }) as never,
    );
    return { element, render: () => render(element) };
  }

  it("shows how the command went and passes the pointer on", async () => {
    const { element, render } = withElement();
    await write(`${A}$ x\r\n${C}`);
    render();
    expect(element.className).toContain("after:bg-warn");
    expect(element.getAttribute("aria-label")).toBe("label");
    await write(D(1) + A);
    expect(element.className).toContain("xterm-decoration");
    expect(element.className).toContain("after:bg-error");
    for (const type of ["mouseenter", "click", "wheel"]) {
      element.dispatchEvent(new Event(type));
    }
    expect(told.onMark.mock.calls.map(([event]) => event)).toEqual([
      "enter",
      "click",
      "leave",
    ]);
    tracker.marks.jump(-1);
    expect(element.className).toContain("after:w-2");
  });

  it("is quiet for a command that went well", async () => {
    const { element, render } = withElement();
    await write(A + run("x", "y\r\n"));
    render();
    expect(element.className).toContain("after:bg-fg-dim");
    tracker.marks.jump(-1);
    expect(element.className).toContain("after:bg-focus");
  });
});

describe("the folder", () => {
  it("is where the shell waits, not where a command runs", async () => {
    expect(tracker.folder()).toBeNull();
    expect(tracker.knowsFolders()).toBe(false);
    await write(cwd("/root") + A);
    expect(tracker.folder()).toBe("/root");
    expect(tracker.movedTo()).toBeNull();
    tracker.noteInput("cd /srv\r");
    await write(`$ cd /srv\r\n${C}`);
    expect(tracker.folder()).toBeNull();
    await write(D() + cwd("/srv") + A);
    expect(tracker.folder()).toBe("/srv");
    expect(tracker.movedTo()).toBe("/srv");
    await write("\x1b[?1049h");
    expect(tracker.folder()).toBeNull();
  });

  it("is not taken from another machine", async () => {
    await write(cwd("/root") + A);
    tracker.noteInput("ssh other\r");
    await write(cwd("/home/evil", "other") + A);
    expect(tracker.folder()).toBeNull();
    expect(tracker.knowsFolders()).toBe(true);
    await write(cwd("/root") + A);
    expect(tracker.folder()).toBe("/root");
  });

  it("trusts the names the host is known by, and none at all", async () => {
    tracker.noteInput("\r");
    await write(cwd("/a", "10.0.0.7"));
    expect(tracker.folder()).toBe("/a");
    await write(cwd("/b", ""));
    expect(tracker.folder()).toBe("/b");
    await write(cwd("/c", "elsewhere"));
    expect(tracker.folder()).toBeNull();
  });

  it("is read from Windows shells and VS Code's form", async () => {
    await write("\x1b]9;9;C:\\Users\\me\x07");
    expect(tracker.folder()).toBe("/C:/Users/me");
    await write("\x1b]633;P;Cwd=C:\\\\Temp\\x20one\x07");
    expect(tracker.folder()).toBe("/C:/Temp one");
    await write("\x1b]633;P;IsWindows=True\x07");
    expect(tracker.folder()).toBe("/C:/Temp one");
  });

  it("starts over with a new shell", async () => {
    await write(cwd("/root") + `${A}$ x\r\n${C}`);
    tracker.restart();
    await write("");
    expect(tracker.knowsFolders()).toBe(false);
    expect(tracker.marks.running).toBeNull();
    await write(cwd("/root", "renamed") + A);
    expect(tracker.folder()).toBe("/root");
  });
});

describe("messages", () => {
  it("passes them on, but not too many", async () => {
    await write("\x1b]9;one\x07\x1b]777;notify;two;x\x07\x1b]99;;three\x07");
    expect(told.onMessage.mock.calls).toEqual([["one"]]);
    for (let i = 0; i < 100; i++) {
      now += 3_000;
      await write(`\x1b]777;notify;t;${i}\x07`);
    }
    expect(told.onMessage).toHaveBeenCalledTimes(20);
    now += 600_000;
    await write("\x1b]99;;later\x07");
    expect(told.onMessage).toHaveBeenLastCalledWith("later");
  });

  it("takes progress and rubbish for no message", async () => {
    await write("\x1b]9;4;1;20\x07\x1b]9;\x07\x1b]777;x\x07\x1b]99;x\x07");
    expect(told.onMessage).not.toHaveBeenCalled();
  });
});

describe("output from before a reattach", () => {
  it("draws the marks again without telling anyone", async () => {
    await write(A + run("before", "x\r\n"));
    vi.clearAllMocks();
    tracker.writeReplay(() =>
      term.write(cwd("/old") + A + run("a", "b\r\n", 1) + "\x1b]9;old\x07"),
    );
    await write("");
    expect(told.onCommandEnd).not.toHaveBeenCalled();
    expect(told.onMessage).not.toHaveBeenCalled();
    expect(tracker.marks.last()).toMatchObject({ exit: 1, ms: null });
    await write("\x1b]9;new\x07");
    expect(told.onMessage).toHaveBeenCalledWith("new");
  });
});
