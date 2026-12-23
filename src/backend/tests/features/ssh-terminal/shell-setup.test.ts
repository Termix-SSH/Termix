import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  atPrompt,
  ShellSetup,
} from "../../../features/ssh-terminal/shell-setup.js";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function setup(shell: "bash" | "zsh" | "fish" | "powershell" = "bash") {
  const write = vi.fn();
  const show = vi.fn();
  const onDone = vi.fn();
  const s = new ShellSetup({ shell, write, show, onDone, nonce: "n1" });
  return { s, write, show, onDone };
}

const answer = (versions = "5.2//", lines = 0) =>
  `\x1b]633;tmx;n1;${versions};${lines}\x07`;

describe("typing the hook", () => {
  it("waits for a quiet prompt and hides everything it types", () => {
    const { s, write, show, onDone } = setup();
    expect(s.output("Welcome\r\n")).toBe("Welcome\r\n");
    vi.advanceTimersByTime(1_000);
    expect(write).not.toHaveBeenCalled();
    expect(s.output("me@box:~$ ")).toBe("me@box:~$ ");
    vi.advanceTimersByTime(149);
    expect(write).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(write).toHaveBeenCalledTimes(1);
    expect(s.output(" test -n ... echoed")).toBe("");
    expect(s.output(`\r\n${answer()}me@box:~$ `)).toBe("");
    expect(show).toHaveBeenCalledExactlyOnceWith("\r\x1b[Jme@box:~$ ");
    expect(onDone).toHaveBeenCalledExactlyOnceWith("ready");
    expect(s.output("later")).toBe("later");
    expect(s.input("x")).toBe(false);
  });

  it("wipes a prompt of several lines, within reason", () => {
    const { s, show } = setup();
    s.output("$ ");
    vi.advanceTimersByTime(150);
    s.output(answer("5.2//", 2));
    expect(show).toHaveBeenCalledWith("\r\x1b[2A\x1b[J");
    const other = setup();
    other.s.output("$ ");
    vi.advanceTimersByTime(150);
    other.s.output("\x1b]633;tmx;n1;5.2//;99999\x07");
    expect(other.show).toHaveBeenCalledWith("\r\x1b[20A\x1b[J");
  });

  it("only waits for PowerShell, which started with its hook", () => {
    const { s, write, onDone } = setup("powershell");
    s.output("PowerShell 7> ");
    vi.advanceTimersByTime(1_000);
    expect(onDone).not.toHaveBeenCalled();
    // Its question about the cursor has to be answered at once.
    expect(s.input("\x1b[1;1R")).toBe(false);
    expect(s.input("cd /srv\r")).toBe(true);
    s.output("\x1b]133;A\x07PS /root> ");
    vi.advanceTimersByTime(150);
    expect(onDone).toHaveBeenCalledExactlyOnceWith("ready");
    expect(write).toHaveBeenCalledExactlyOnceWith("cd /srv\r");
  });

  it("types again when .bashrc started another shell", () => {
    const { s, write, onDone } = setup();
    s.output("> ");
    vi.advanceTimersByTime(150);
    s.output(answer("//3.7"));
    expect(write).toHaveBeenCalledTimes(2);
    expect(write.mock.calls[1][0]).toContain("$FISH_VERSION");
    s.output(answer("//3.7"));
    expect(onDone).toHaveBeenCalledWith("ready");
  });

  it("sends what the user typed meanwhile after it", () => {
    const { s, write } = setup();
    s.output("$ ");
    vi.advanceTimersByTime(150);
    expect(s.input("ls")).toBe(true);
    expect(s.input("\r")).toBe(true);
    s.output(answer());
    expect(write).toHaveBeenLastCalledWith("ls\r");
  });
});

describe("staying away", () => {
  it("from a server that sends its own marks", () => {
    const { s, write, onDone } = setup();
    expect(s.output("\x1b]133;A\x07$ ")).toBe("\x1b]133;A\x07$ ");
    vi.advanceTimersByTime(20_000);
    expect(onDone).toHaveBeenCalledExactlyOnceWith("own-marks");
    expect(write).not.toHaveBeenCalled();
  });

  it("from tmux and other full screen programs", () => {
    const { s, write, onDone } = setup();
    s.output("\x1b[?1049h$ ");
    vi.advanceTimersByTime(20_000);
    expect(onDone).toHaveBeenCalledExactlyOnceWith("full-screen");
    expect(write).not.toHaveBeenCalled();
  });

  it("from a question at login, and lets the answer through", () => {
    const { s, write, onDone } = setup();
    s.output("Accept the terms? [y/n] ");
    expect(s.input("y\r")).toBe(true);
    vi.advanceTimersByTime(1_500);
    expect(onDone).toHaveBeenCalledWith("no-prompt");
    expect(write).toHaveBeenCalledExactlyOnceWith("y\r");
  });

  it("from a shell that never shows a prompt", () => {
    const { s, write, onDone } = setup();
    s.output("loading");
    vi.advanceTimersByTime(10_000);
    expect(onDone).toHaveBeenCalledWith("no-prompt");
    expect(write).not.toHaveBeenCalled();
  });
});

describe("when the hook does not work", () => {
  it("shows what was held back once the wait is over", () => {
    const { s, show, onDone } = setup();
    s.output("$ ");
    vi.advanceTimersByTime(150);
    s.output("bash: syntax error\r\n$ ");
    vi.advanceTimersByTime(4_000);
    expect(show).toHaveBeenCalledWith("bash: syntax error\r\n$ ");
    expect(onDone).toHaveBeenCalledExactlyOnceWith("no-answer");
  });

  it("does not hold back endless output", () => {
    const { s, show, onDone } = setup();
    s.output("$ ");
    vi.advanceTimersByTime(150);
    s.output("x".repeat(300 * 1024));
    expect(onDone).toHaveBeenCalledWith("no-answer");
    expect(show).toHaveBeenCalledTimes(1);
  });

  it("does not take a mark without its own number for an answer", () => {
    const { s, onDone } = setup();
    s.output("$ ");
    vi.advanceTimersByTime(150);
    s.output("\x1b]633;tmx;other;5.2//;0\x07");
    expect(onDone).not.toHaveBeenCalled();
  });

  it("says when another kind of shell answered", () => {
    const { s, onDone } = setup();
    s.output("$ ");
    vi.advanceTimersByTime(150);
    s.output(answer("//", 0));
    expect(onDone).toHaveBeenCalledWith("other-shell");
  });

  it("writes nothing to a shell that closed", () => {
    const { s, write, show, onDone } = setup();
    s.output("$ ");
    s.input("ls\r");
    s.close();
    s.close();
    vi.advanceTimersByTime(20_000);
    expect(onDone).toHaveBeenCalledExactlyOnceWith("closed");
    expect(write).not.toHaveBeenCalled();
    expect(show).not.toHaveBeenCalled();
  });
});

describe("atPrompt", () => {
  it.each([
    "me@box:~$ ",
    "\x1b[32m~\x1b[0m \x1b[35m❯\x1b[0m ",
    "box# \x1b[K",
    "PS C:\\Users\\me> ",
    "no sign\x1b[?2004h",
    "\x1b]0;title\x07box% ",
  ])("sees a prompt in %j", (output) => expect(atPrompt(output)).toBe(true));

  it.each([
    "Password: ",
    "[y/n] ",
    "costs 5$\r\nloading",
    "$ \r\n",
    "a\x1b[?2004h$ ls\r\n\x1b[?2004l",
    "",
  ])("sees none in %j", (output) => expect(atPrompt(output)).toBe(false));
});
