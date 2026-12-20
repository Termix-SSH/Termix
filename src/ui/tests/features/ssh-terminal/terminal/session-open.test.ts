import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  keybindings: vi.fn(async (): Promise<unknown[]> => [
    { id: "a", enabled: true },
    { id: "b", enabled: false },
  ]),
  logActivity: vi.fn(async () => {}),
  history: vi.fn(async (): Promise<string[]> => ["ls -la"]),
  renderers: vi.fn(() => ({ dispose: vi.fn() })),
  mirror: vi.fn(),
  watch: vi.fn(),
  open: vi.fn(),
}));

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getCustomKeybindings: mocks.keybindings,
  logActivity: mocks.logActivity,
}));
vi.mock(
  "../../../../features/ssh-terminal/terminal-api",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    getCommandHistory: mocks.history,
    saveCommandToHistory: vi.fn(async () => {}),
  }),
);
vi.mock(
  "../../../../features/ssh-terminal/terminal/terminal-renderers",
  () => ({
    loadRendererAddons: mocks.renderers,
  }),
);
vi.mock(
  "../../../../features/ssh-terminal/terminal-tools/broadcast/broadcast-store",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    mirrorTypedInput: mocks.mirror,
  }),
);
vi.mock(
  "../../../../features/ssh-terminal/terminal-tools/watch/watch-store",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    noteWatchInput: mocks.watch,
  }),
);

import { TerminalSession } from "../../../../features/ssh-terminal/terminal/session/terminal-session";
import type {
  SessionEnv,
  SessionProps,
} from "../../../../features/ssh-terminal/terminal/session/session-types";
import { DEFAULT_TERMINAL_CONFIG } from "../../../../features/ssh-terminal/look/terminal-themes";
import {
  effectiveConfig,
  themeColorsFor,
} from "../../../../features/ssh-terminal/terminal/session/terminal-options";

function makeEnv(extra: Partial<SessionEnv> = {}): SessionEnv {
  return {
    t: (key: string) => key,
    config: { ...DEFAULT_TERMINAL_CONFIG },
    user: { commandAutocomplete: true },
    addLog: vi.fn(),
    confirm: vi.fn(async () => false),
    savedHosts: [],
    toolButtons: [],
    dockIds: ["notes"],
    api: {},
    ...extra,
  } as unknown as SessionEnv;
}

function makeProps(extra: Partial<SessionProps> = {}): SessionProps {
  return {
    hostConfig: { id: 4, ip: "10.0.0.4", username: "ada", port: 22 },
    isVisible: false,
    isQuickConnect: false,
    disableAutoFocus: true,
    splitScreen: false,
    sessionTabId: "tab-1",
    onTitleChange: vi.fn(),
    ...extra,
  } as unknown as SessionProps;
}

let sessions: TerminalSession[] = [];
function openSession(props = makeProps(), env = makeEnv()) {
  const s = new TerminalSession(props, env);
  sessions.push(s);
  vi.spyOn(s, "autoConnect").mockImplementation(() => {});
  const parent = document.createElement("div");
  const element = document.createElement("div");
  parent.appendChild(element);
  document.body.appendChild(parent);
  s.open(element);
  return { s, element };
}

beforeEach(() => {
  sessions = [];
  localStorage.clear();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    cb(0);
    return 1;
  });
  for (const fn of Object.values(mocks)) fn.mockClear();
});

afterEach(() => {
  for (const s of sessions) s.dispose();
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("opening a session", () => {
  it("creates xterm with its addons, keybindings and history", async () => {
    const { s, element } = openSession();
    expect(s.term).not.toBeNull();
    expect(s.fitAddon).not.toBeNull();
    const textarea = element.querySelector("textarea");
    expect(textarea?.getAttribute("autocorrect")).toBe("off");
    await vi.waitFor(() =>
      expect(s.customKeybindings).toEqual([{ id: "a", enabled: true }]),
    );
    await vi.waitFor(() => expect(s.autocomplete.history).toEqual(["ls -la"]));
    window.dispatchEvent(new Event("customKeybindingsChanged"));
    expect(mocks.keybindings).toHaveBeenCalledTimes(2);
    // A second open only moves the session.
    const other = document.createElement("div");
    s.open(other);
    expect(s.element).toBe(other);
  });

  it("keeps old keybindings when loading them fails", async () => {
    mocks.keybindings.mockRejectedValueOnce(Error("x"));
    const { s } = openSession();
    await Promise.resolve();
    await Promise.resolve();
    expect(s.customKeybindings).toEqual([]);
  });

  it("loads renderers and drops them again", async () => {
    const { s } = openSession(makeProps(), makeEnv({ user: {} } as never));
    s.loadRenderers();
    await vi.waitFor(() => expect(mocks.renderers).toHaveBeenCalled());
    const none = openSession(
      makeProps(),
      makeEnv({ user: { gpuRendering: false, inlineImages: false } } as never),
    );
    mocks.renderers.mockClear();
    none.s.loadRenderers();
    await Promise.resolve();
    expect(mocks.renderers).not.toHaveBeenCalled();
  });

  it("forwards the window title", () => {
    const props = makeProps();
    const { s } = openSession(props);
    s.term!.write("\x1b]0;my title\x07");
    return vi.waitFor(() =>
      expect(props.onTitleChange).toHaveBeenCalledWith("my title"),
    );
  });
});

describe("updates", () => {
  it("reacts to visibility, settings, renderers and host changes", () => {
    vi.useFakeTimers();
    const props = makeProps();
    const env = makeEnv();
    const { s } = openSession(props, env);
    const fit = vi.spyOn(s, "performFit");
    s.update({ ...props, isVisible: true }, env);
    vi.advanceTimersByTime(60);
    s.update(
      { ...props, isVisible: true, disableAutoFocus: false },
      { ...env, config: { ...env.config, fontSize: 20 } },
    );
    s.update(
      { ...props, isVisible: true, hostConfig: { ...props.hostConfig, id: 5 } },
      {
        ...env,
        user: { gpuRendering: false, commandAutocomplete: false },
      } as never,
    );
    expect(s.autocomplete.history).toEqual([]);
    expect(fit).toHaveBeenCalled();
    s.update({ ...props, isVisible: false }, env);
    expect(s.lastFittedSize).toBeNull();
  });

  it("ignores updates before it opens", () => {
    const s = new TerminalSession(makeProps(), makeEnv());
    sessions.push(s);
    s.update(makeProps({ isVisible: true }), makeEnv());
    expect(s.term).toBeNull();
  });

  it("logs history load failures", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.history.mockRejectedValueOnce(Error("x"));
    const { s } = openSession();
    await vi.waitFor(() => expect(error).toHaveBeenCalled());
    expect(s.autocomplete.history).toEqual([]);
    error.mockRestore();
  });
});

describe("sizes and fonts", () => {
  it("zooms and saves the size per host", () => {
    const { s } = openSession(makeProps({ isVisible: true }));
    const before = s.term!.options.fontSize!;
    s.changeFontSize(1);
    expect(s.term!.options.fontSize).toBeGreaterThan(before);
    expect(s.fontSize).toBe(s.term!.options.fontSize);
    s.changeFontSize(-1);
    expect(s.term!.options.fontSize).toBe(before);
    s.term!.options.fontSize = 8;
    s.changeFontSize(-1);
    expect(s.term!.options.fontSize).toBe(8);
  });

  it("tells the server a new size once", () => {
    vi.useFakeTimers();
    const { s } = openSession();
    const sent: unknown[] = [];
    s.ws = {
      readyState: 1,
      send: (d: string) => sent.push(JSON.parse(d)),
      close: vi.fn(),
    } as never;
    s.scheduleNotify(100, 30);
    s.scheduleNotify(101, 30);
    vi.advanceTimersByTime(150);
    expect(sent).toEqual([{ type: "resize", data: { cols: 101, rows: 30 } }]);
    s.scheduleNotify(101, 30);
    vi.advanceTimersByTime(150);
    expect(sent).toHaveLength(1);
    s.scheduleNotify(0, 30);
    vi.advanceTimersByTime(150);
    expect(sent).toHaveLength(1);
  });

  it("follows the shared size when joining a share", () => {
    const { s } = openSession(
      makeProps({
        hostConfig: {
          id: 4,
          ip: "x",
          username: "u",
          port: 22,
          joinShareId: "sh",
        },
      } as never),
    );
    s.applySharedSize({ cols: 90, rows: 20 });
    expect(s.term!.cols).toBe(90);
    s.applySharedSize({ cols: 0, rows: 20 });
    s.applySharedSize({ cols: 1.5, rows: 20 });
    expect(s.term!.cols).toBe(90);
    s.fitTerminal();
    expect(s.term!.rows).toBe(20);
    s.scheduleNotify(10, 10);
    expect(s.pendingSize).toBeNull();
  });

  it("fits only when visible unless asked", () => {
    const { s } = openSession();
    s.lastFittedSize = null;
    s.performFit();
    expect(s.lastFittedSize).toBeNull();
    s.performFit(false);
    expect(s.state.isFitted).toBe(true);
  });

  it("repaints with new options", () => {
    const { s } = openSession();
    s.env = makeEnv({
      config: { ...DEFAULT_TERMINAL_CONFIG, cursorStyle: "underline" },
    });
    s.applyOptions();
    expect(s.term!.options.cursorStyle).toBe("underline");
  });
});

describe("input and messages", () => {
  it("sends typed input and mirrors it to broadcast and watch", () => {
    vi.useFakeTimers();
    const { s } = openSession();
    const send = vi.fn();
    s.ws = { readyState: 1, send, close: vi.fn() } as never;
    s.sendUserInput("ls");
    expect(mocks.watch).toHaveBeenCalledWith("tab-1");
    expect(mocks.mirror).toHaveBeenCalledWith("tab-1", "ls");
    s.suppressMirror = true;
    s.sendUserInput("pw");
    expect(mocks.mirror).toHaveBeenCalledTimes(1);
    s.runCommand("  uptime ");
    expect(JSON.parse(send.mock.calls.at(-1)[0])).toEqual({
      type: "input",
      data: "uptime\r",
    });
    s.runCommand("   ");
    vi.advanceTimersByTime(60);
    (s.ws as unknown as { readyState: number }).readyState = 3;
    s.sendUserInput("x");
    s.runCommand("x");
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("keeps connect messages for late listeners and tracks sharing", () => {
    const { s } = openSession();
    s.connectMessages = [];
    const listener = vi.fn(() => {
      throw Error("bad listener");
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    s.sessionListeners.add(listener);
    s.emitSessionMessage({ type: "totp_required" } as never);
    expect(s.connectMessages).toHaveLength(1);
    s.emitSessionMessage({
      type: "participants",
      participants: [{ isOwner: true }, { isOwner: false }],
    } as never);
    expect(s.state.sessionShared).toBe(true);
    for (let i = 0; i < 60; i++) s.emitSessionMessage({ type: "x" } as never);
    expect(s.connectMessages).toHaveLength(50);
    s.emitSessionMessage({ type: "session_closed" } as never);
    expect(s.connectMessages).toBeNull();
    expect(s.state.sessionShared).toBe(false);
    expect(s.lastParticipants).toBeNull();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it("logs activity once per host", async () => {
    const { s } = openSession();
    await s.logTerminalActivity();
    await s.logTerminalActivity();
    expect(mocks.logActivity).toHaveBeenCalledTimes(1);
    expect(mocks.logActivity).toHaveBeenCalledWith(
      "terminal",
      4,
      "ada@10.0.0.4",
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const other = openSession(
      makeProps({
        hostConfig: { id: 6, name: "db", ip: "x", username: "u", port: 22 },
      } as never),
    );
    mocks.logActivity.mockRejectedValueOnce(Error("x"));
    await other.s.logTerminalActivity();
    await other.s.logTerminalActivity();
    expect(mocks.logActivity).toHaveBeenLastCalledWith("terminal", 6, "db");
    warn.mockRestore();
  });

  it("toggles and closes the dock", () => {
    vi.useFakeTimers();
    const { s } = openSession();
    s.toggleDock();
    expect(s.state.dock).toEqual({ id: "notes", props: {} });
    s.toggleDock();
    expect(s.state.dock).toBeNull();
    s.toggleDock();
    s.closeDock();
    vi.advanceTimersByTime(60);
    expect(s.state.dock).toBeNull();
  });

  it("disposes once and drops the terminal", () => {
    const { s } = openSession();
    s.dispose();
    s.dispose();
    expect(s.term).toBeNull();
    expect(s.element).toBeNull();
  });
});

describe("terminal options", () => {
  it("prefers the host's saved theme", () => {
    localStorage.setItem("terminal_theme_host_4", "dracula");
    expect(effectiveConfig({ ...DEFAULT_TERMINAL_CONFIG }, 4).theme).toBe(
      "dracula",
    );
    expect(
      effectiveConfig({ ...DEFAULT_TERMINAL_CONFIG, theme: "" }, 5).theme,
    ).toBe(DEFAULT_TERMINAL_CONFIG.theme);
  });

  it("resolves colors for a preview theme", () => {
    const colors = themeColorsFor(
      { config: { ...DEFAULT_TERMINAL_CONFIG }, appTheme: "dark" } as never,
      "dracula",
    );
    expect(colors.background).toEqual(expect.any(String));
  });
});
