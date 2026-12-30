import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CommandTracker,
  type CommandTrackerOptions,
} from "@/features/ssh-terminal/terminal/command-history/command-tracker";

const save = vi.fn(async (_hostId: number, _command: string) => true);
const onLineSubmitted = vi.fn();
const onCommandSaved = vi.fn();
let options: CommandTrackerOptions;
let tracker: CommandTracker;

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  options = {
    enabled: () => true,
    hostId: () => 7,
    save,
    onLineSubmitted,
    onCommandSaved,
  };
  tracker = new CommandTracker(options);
});
afterEach(() => {
  tracker.dispose();
  vi.useRealTimers();
});

/** Types keys one at a time, with the terminal showing each. */
function type(text: string, shown = true): void {
  for (const char of text) {
    tracker.track(char);
    if (shown) tracker.output(char);
  }
}
const enter = () => {
  tracker.track("\r");
  tracker.output("\r\n");
};
const saved = () => save.mock.calls.map(([, command]) => command);

describe("CommandTracker", () => {
  it("saves a shown line and tells who asked once the server kept it", async () => {
    type("ls -la");
    enter();
    expect(save).toHaveBeenCalledExactlyOnceWith(7, "ls -la");
    expect(onLineSubmitted).toHaveBeenCalledWith("ls -la");
    await vi.advanceTimersByTimeAsync(0);
    expect(onCommandSaved).toHaveBeenCalledWith("ls -la");
  });

  it("remembers nothing the server skipped", async () => {
    save.mockResolvedValueOnce(false);
    type("export TOKEN=x");
    enter();
    await vi.advanceTimersByTimeAsync(0);
    expect(onCommandSaved).not.toHaveBeenCalled();
  });

  it("leaves the space at the start for the server to see", () => {
    type(" ls ");
    enter();
    expect(saved()).toEqual([" ls"]);
  });

  it("drops a line the terminal did not show, whatever the prompt says", () => {
    tracker.output("Vault key for bob> ");
    type("Vault9", false);
    enter();
    tracker.output("Welcome Vault9 user\r\n");
    vi.advanceTimersByTime(10_000);
    expect(save).not.toHaveBeenCalled();
    expect(onLineSubmitted).not.toHaveBeenCalled();
  });

  it("drops a line shown as stars", () => {
    for (const char of "hunter2") {
      tracker.track(char);
      tracker.output("*");
    }
    enter();
    expect(save).not.toHaveBeenCalled();
  });

  it("waits for a slow line to show up", () => {
    type("uptime", false);
    tracker.track("\r");
    expect(save).not.toHaveBeenCalled();
    tracker.output("upt");
    tracker.output("ime\r\nup 3 days\r\n");
    expect(saved()).toEqual(["uptime"]);
  });

  it("reads through colors, redraws and corrections", () => {
    tracker.track("lx\x7fs");
    tracker.output("\x1b[32ml\x1b[0mx\b \b\x1b[1ms\x1b[0m");
    enter();
    expect(saved()).toEqual(["ls"]);
  });

  it("keeps the lines of a paste apart", () => {
    tracker.track("one\rtwo\r");
    tracker.output("one\r\nout\r\ntwo\r\nout\r\n");
    vi.advanceTimersByTime(10_000);
    expect(saved()).toContain("one");
  });

  it("saves only the first lines of a big paste", () => {
    const lines = Array.from({ length: 5_000 }, (_, i) => `line ${i}`);
    tracker.track(lines.join("\r") + "\r");
    expect(vi.getTimerCount()).toBeLessThanOrEqual(50);
    tracker.output(lines.join("\r\n") + "\r\n");
    vi.advanceTimersByTime(10_000);
    expect(saved()).toEqual(lines.slice(0, 50));
  });

  it("does not follow a full-screen app or a password prompt", () => {
    options.isFullScreen = () => true;
    type("ihello");
    enter();
    options.isFullScreen = () => false;
    options.isPasswordInput = () => true;
    type("hunter2");
    enter();
    expect(save).not.toHaveBeenCalled();
  });

  describe("with shell marks", () => {
    beforeEach(() => {
      options.readsScreen = () => true;
    });

    it("takes the command from the screen", () => {
      type("cat RE");
      tracker.track("\t");
      tracker.output("ADME.md");
      enter();
      expect(save).not.toHaveBeenCalled();
      tracker.commandStarted("cat README.md");
      expect(saved()).toEqual(["cat README.md"]);
    });

    it("saves a command from the shell's own history", () => {
      tracker.track("\x1b[A");
      tracker.output("make test");
      enter();
      tracker.commandStarted("make test");
      expect(saved()).toEqual(["make test"]);
    });

    it("falls back to the keys when the screen is unclear or silent", () => {
      type("ls");
      enter();
      tracker.commandStarted("> _");
      type("pwd");
      enter();
      vi.advanceTimersByTime(1_000);
      expect(saved()).toEqual(["ls", "pwd"]);
    });

    it("ignores an Enter on an empty line", () => {
      enter();
      vi.advanceTimersByTime(10_000);
      expect(save).not.toHaveBeenCalled();
    });
  });
});
