import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fixture } from "../session-fixture";
import { registerSession } from "../../../../../features/ssh-terminal/session-registry";
import {
  resetWatchStore,
  setWatchAlertSender,
  setWatchRule,
} from "../../../../../features/ssh-terminal/terminal-tools/watch/watch-store";
import { createSessionShell } from "../../../../../features/ssh-terminal/terminal/shell/session-shell";
import { createKeyHandler } from "../../../../../features/ssh-terminal/terminal/session/key-handler";
import { markGutter } from "@/features/ssh-terminal/terminal/session/terminal-spacing";

const toast = vi.hoisted(() => ({ info: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const post = vi.fn(async () => ({}));
const command = (end = "\x1b]133;D;0\x07") =>
  `\x1b]7;file://web/srv\x07\x1b]133;A\x07$ x\r\n\x1b]133;C\x07out\r\n${end}`;

function open(config: Record<string, unknown> = {}) {
  const f = fixture({ id: 7, name: "Web" });
  const s = f.session;
  s.env = {
    ...s.env,
    api: { post } as never,
    config: { ...s.env.config, ...config },
  };
  s.shell = createSessionShell(s, f.term);
  const write = (data: string) =>
    new Promise<void>((resolve) => f.term.write(data, resolve));
  return { ...f, s, write };
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  resetWatchStore();
  vi.restoreAllMocks();
});

describe("messages from programs", () => {
  it("shows them under the host's name and passes them on", async () => {
    const { write } = open();
    await write("\x1b]9;Termix: sign in again\x07");
    expect(toast.info).toHaveBeenCalledWith("terminalTools.programMessage", {
      description: "Termix: sign in again",
    });
    expect(post).toHaveBeenCalledWith("/program-message", {
      hostId: 7,
      text: "Termix: sign in again",
    });
  });

  it("shows none with the host's setting off", async () => {
    const { write } = open({ programNotifications: false });
    await write("\x1b]9;hi\x07");
    expect(toast.info).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it("shows none while the terminal is in front", async () => {
    const { s, write } = open();
    s.props = { ...s.props, isVisible: true };
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    await write("\x1b]9;hi\x07");
    expect(toast.info).not.toHaveBeenCalled();
    focus.mockReturnValue(false);
    await write("\x1b]777;notify;hi\x07");
    expect(toast.info).toHaveBeenCalledTimes(0);
    s.shell!.dispose();
    s.shell = createSessionShell(s, s.term!);
    await write("\x1b]777;notify;hi\x07");
    expect(toast.info).toHaveBeenCalledTimes(1);
  });

  it("keeps a quick connection's messages in the browser", async () => {
    const { s, write } = open();
    s.props = { ...s.props, isQuickConnect: true };
    await write("\x1b]9;hi\x07");
    expect(toast.info).toHaveBeenCalledTimes(1);
    expect(post).not.toHaveBeenCalled();
  });
});

describe("the end of a command", () => {
  it("fires a command rule of its tab", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_000);
    const { s, write } = open();
    s.props = { ...s.props, sessionTabId: "tab" };
    const close = registerSession(
      { id: "tab", hostId: 7, visible: false },
      s.handle,
    );
    const alert = vi.fn();
    setWatchAlertSender(alert);
    const rule = { id: "r", name: "r", kind: "command" as const, seconds: 30 };
    setWatchRule("tab", rule, true);
    await write(command(""));
    clock.mockReturnValue(32_000);
    await write("\x1b]133;D;2\x07");
    expect(alert).toHaveBeenCalledExactlyOnceWith("tab", rule, {
      command: { exit: 2, ms: 31_000 },
    });
    close();
  });
});

describe("the room for the marks", () => {
  it("is kept from the start where marks will come", () => {
    expect(markGutter(open().s)).toBe(0);
    expect(markGutter(open({ shellIntegration: "auto" }).s)).toBe(12);
    expect(
      markGutter(open({ shellIntegration: "auto", autoTmux: true }).s),
    ).toBe(0);
  });

  it("is made when a server sends marks by itself", async () => {
    const { s, write } = open();
    const fit = vi.spyOn(s, "performFit").mockImplementation(() => {});
    await write(command());
    await vi.waitFor(() => expect(fit).toHaveBeenCalled());
    expect(markGutter(s)).toBe(12);
  });
});

describe("the terminal's handle and keys", () => {
  it("opens Files in the shell's folder without asking the server", async () => {
    const { s, write, socket } = open();
    const files = vi.fn();
    s.props = { ...s.props, onOpenFileManager: files };
    await write(command());
    s.handle.openFileManager();
    expect(files).toHaveBeenCalledWith("/srv");
    await expect(s.handle.getCwd()).resolves.toBe("/srv");
    expect(socket.send).not.toHaveBeenCalled();
  });

  it("asks the server while the folder is not known", async () => {
    const { s, write, socket, message } = open();
    await expect(s.handle.movedTo!()).resolves.toBeNull();
    await write(command(""));
    const moved = s.handle.movedTo!();
    expect(socket.send).toHaveBeenCalledWith('{"type":"get_cwd"}');
    message("cwd", { path: "/var/log" });
    await expect(moved).resolves.toBe("/var/log");
  });

  it("says where a copy should start once the shell moved", async () => {
    const { s, write } = open();
    await write("\x1b]7;file://web/root\x07");
    await expect(s.handle.movedTo!()).resolves.toBeNull();
    expect(s.handle.shellFolder!()).toBeNull();
    s.send({ type: "input", data: "cd /srv\r" });
    await write(command());
    await expect(s.handle.movedTo!()).resolves.toBe("/srv");
    expect(s.handle.shellFolder!()).toBe("/srv");
  });

  it("hands out the last output, and takes the jump keys", async () => {
    const { s, write } = open();
    const handler = createKeyHandler(s);
    const up = () =>
      new KeyboardEvent("keydown", {
        key: "ArrowUp",
        ctrlKey: true,
        shiftKey: true,
        cancelable: true,
      });
    // Nothing is marked, so the shell gets the key.
    expect(handler(up())).toBe(true);
    expect(s.handle.lastOutput!()).toBeNull();
    expect(s.handle.hasCommands!()).toBe(false);
    await write(command());
    expect(s.handle.lastOutput!()).toBe("out");
    expect(s.handle.hasCommands!()).toBe(true);
    expect(s.handle.jumpToCommand!(-1)).toBe(true);
    expect(handler(up())).toBe(false);
    s.handle.resetDisplay();
    expect(s.handle.hasCommands!()).toBe(false);
  });

  it("does not take a replay for news, and starts over with a new shell", async () => {
    const { s, write, message } = open();
    message("data", { data: `${command()}\x1b]9;old\x07`, replay: true });
    await write("");
    expect(toast.info).not.toHaveBeenCalled();
    expect(s.handle.hasCommands!()).toBe(true);
    message("connected", { message: "Session reattached" });
    await write("");
    expect(s.shell!.knowsFolders()).toBe(true);
    message("connected", { newSession: true });
    await write("");
    expect(s.shell!.knowsFolders()).toBe(false);
  });
});
