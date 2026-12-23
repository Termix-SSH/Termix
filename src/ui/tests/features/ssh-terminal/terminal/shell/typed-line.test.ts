import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Terminal } from "@xterm/xterm";
import { ShellTracker } from "@/features/ssh-terminal/terminal/shell/shell-tracker";

const A = "\x1b]133;A\x07";
const C = "\x1b]133;C\x07";
const PROMPT = `${A}bob@web:~$ `;

let term: Terminal;
let tracker: ShellTracker;
const onCommandStart = vi.fn();

const write = (data: string) =>
  new Promise<void>((resolve) => term.write(data, resolve));

beforeEach(async () => {
  vi.clearAllMocks();
  term = new Terminal({ cols: 30, rows: 6, allowProposedApi: true });
  tracker = new ShellTracker(term, {
    hostNames: () => [],
    onFirstMark: vi.fn(),
    onCommandEnd: vi.fn(),
    onMessage: vi.fn(),
    onMark: vi.fn(),
    onCommandStart,
    label: () => "",
  });
  await write(PROMPT);
});
afterEach(() => {
  tracker.dispose();
  term.dispose();
});

describe("reading the command off the screen", () => {
  it("reads what was typed, completed and recalled", async () => {
    tracker.noteInput("c");
    await write("cat README.md");
    expect(tracker.typed.known).toBe(true);
    await write(`\r\n${C}text\r\n`);
    expect(onCommandStart).toHaveBeenCalledExactlyOnceWith("cat README.md");
  });

  it("keeps a leading space", async () => {
    tracker.noteInput(" ");
    await write(` ls\r\n${C}`);
    expect(onCommandStart).toHaveBeenCalledWith(" ls");
  });

  it("joins a wrapped command", async () => {
    tracker.noteInput("e");
    const long = `echo ${"a b ".repeat(12)}end`;
    await write(`${long}\r\n${C}`);
    expect(onCommandStart).toHaveBeenCalledWith(long);
  });

  it("leaves out a prompt on the right", async () => {
    tracker.noteInput("l");
    await write(`ls\x1b[30G9\x1b[15G\r\n${C}`);
    expect(onCommandStart).toHaveBeenCalledWith("ls");
  });

  it("does not guess at several lines, a cleared screen or a resize", async () => {
    tracker.noteInput("f");
    await write(`for x in 1; do\r\n> echo; done\r\n${C}${PROMPT}`);
    tracker.noteInput("\x0c");
    await write(`\x1b[H\x1b[2Jls\r\n${C}${PROMPT}`);
    tracker.noteInput("l");
    term.resize(40, 6);
    await write(`ls\r\n${C}`);
    expect(onCommandStart.mock.calls).toEqual([[null], [null], [null]]);
  });

  it("knows nothing while a command runs", async () => {
    tracker.noteInput("s");
    await write(`sudo x\r\n${C}Password: `);
    tracker.noteInput("h");
    expect(tracker.typed.known).toBe(false);
  });
});
