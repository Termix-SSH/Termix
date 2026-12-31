import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  confirmPaste: vi.fn(async () => true),
  fillPassword: vi.fn(),
  pasteImage: vi.fn(async () => {}),
  pickImage: vi.fn(),
  uploadDropped: vi.fn(async () => {}),
  noteWatchInput: vi.fn(),
  invokeAction: vi.fn(async () => {}),
}));

vi.mock("../../../../features/ssh-terminal/terminal/session/clipboard", () => ({
  confirmPaste: mocks.confirmPaste,
}));
vi.mock(
  "../../../../features/ssh-terminal/terminal/session/password-fill",
  () => ({ fillPasswordAtPrompt: mocks.fillPassword }),
);
vi.mock("../../../../features/ssh-terminal/terminal/session/uploads", () => ({
  pasteClipboardImage: mocks.pasteImage,
  pickImage: mocks.pickImage,
  uploadDroppedFiles: mocks.uploadDropped,
}));
vi.mock(
  "../../../../features/ssh-terminal/terminal-tools/watch/watch-store",
  () => ({ noteWatchInput: mocks.noteWatchInput }),
);
vi.mock("@/app-api", () => ({ invokeAction: mocks.invokeAction }));

import {
  createOverlayProps,
  createSessionHandle,
  createSlotApi,
  extraTools,
  openFilesAtCwd,
  openToolView,
} from "../../../../features/ssh-terminal/terminal/session/session-handle";
import type { TerminalSession } from "../../../../features/ssh-terminal/terminal/session/terminal-session";
import { createStore } from "../../../../features/ssh-terminal/terminal/session/store";

function fakeTerm() {
  return {
    cols: 100,
    rows: 30,
    modes: { applicationCursorKeysMode: true, bracketedPasteMode: true },
    buffer: {
      active: {
        length: 1,
        baseY: 0,
        getLine: () => ({ isWrapped: false, translateToString: () => "hello" }),
      },
    },
    focus: vi.fn(),
    paste: vi.fn(),
    getSelection: () => "sel",
    scrollToLine: vi.fn(),
    selectLines: vi.fn(),
    clearSelection: vi.fn(),
    clear: vi.fn(),
    reset: vi.fn(),
  };
}

function fakeSession(extra: Record<string, unknown> = {}) {
  const ws = { readyState: 1, send: vi.fn(), close: vi.fn() };
  const session = {
    ws,
    term: fakeTerm(),
    state: { isConnected: true, isTmuxAttached: false },
    props: {
      host: { id: 4, name: "web" },
      hostConfig: { id: 4, instanceId: "tab-1" },
      isQuickConnect: false,
      sessionTabId: "tab-1",
      onOpenFileManager: vi.fn(),
    },
    env: {
      config: { backspaceMode: "control-h" },
      toolButtons: [{ actionId: "plugin.run", titleKey: "plugin.title" }],
      confirm: vi.fn(async () => true),
    },
    t: (key: string) => key,
    search: { open: vi.fn() },
    set: vi.fn(),
    send: vi.fn(() => true),
    sendUserInput: vi.fn(),
    changeFontSize: vi.fn(),
    runCommand: vi.fn(),
    disconnect: vi.fn(),
    reconnect: vi.fn(),
    performFit: vi.fn(),
    scheduleNotify: vi.fn(),
    hardRefresh: vi.fn(),
    setError: vi.fn(),
    clearConnectTimer: vi.fn(),
    tracker: { track: vi.fn() },
    cwdWaiters: [] as Array<(path: string) => void>,
    delayWaiters: new Map<number, (ms: number | null) => void>(),
    detailsWaiters: new Map<number, (details: unknown) => void>(),
    delayId: 0,
    sessionId: "sess-1",
    sessionOrigin: "http://core",
    connectedAt: 1234,
    stopped: false,
    connecting: false,
    isReconnecting: false,
    reconnectTimer: null as unknown,
    passwordInput: true,
    suppressMirror: false,
    outputListeners: new Set<unknown>(),
    sessionListeners: new Set<(message: unknown) => void>(),
    connectMessages: [{ type: "a" }],
    lastParticipants: { type: "participants" } as unknown,
    connectTimeoutHolds: 0,
    currentHostConfig: { id: 4 },
    slotApi: null as unknown,
    handle: { focus: vi.fn() },
    ...extra,
  };
  const s = session as unknown as TerminalSession;
  session.slotApi = createSlotApi(s);
  return { session, s, ws };
}

beforeEach(() => {
  for (const fn of Object.values(mocks)) fn.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("openFilesAtCwd", () => {
  it("asks the shell for its directory, or opens the root", () => {
    const { session, s } = fakeSession();
    openFilesAtCwd(s);
    expect(session.send).toHaveBeenCalledWith({ type: "get_cwd" });
    expect(session.props.onOpenFileManager).not.toHaveBeenCalled();
    session.send.mockReturnValueOnce(false);
    openFilesAtCwd(s);
    expect(session.props.onOpenFileManager).toHaveBeenCalledWith("/");
  });
});

describe("openToolView", () => {
  it("opens search, watch, send key and the reset prompt", async () => {
    const { session, s } = fakeSession();
    openToolView(s, "find");
    expect(session.search.open).toHaveBeenCalledWith(false);
    openToolView(s, "findAll");
    expect(session.search.open).toHaveBeenCalledWith(true);
    openToolView(s, "watch");
    expect(session.set).toHaveBeenCalledWith({ showWatch: true });
    openToolView(s, "sendKey");
    expect(session.set).toHaveBeenCalledWith({ customKeyOpen: true });
    openToolView(s, "fix" as never);
    await vi.waitFor(() =>
      expect(session.sendUserInput).toHaveBeenCalledWith("stty sane; reset\r"),
    );
    session.env.confirm.mockResolvedValueOnce(false);
    openToolView(s, "fix" as never);
    await Promise.resolve();
    await Promise.resolve();
    expect(session.sendUserInput).toHaveBeenCalledTimes(1);
  });
});

describe("extraTools", () => {
  it("is empty when not connected or not a saved host", () => {
    expect(
      extraTools(
        fakeSession({ state: { isConnected: false, isTmuxAttached: false } }).s,
      ),
    ).toEqual([]);
    const { session, s } = fakeSession();
    session.props.host = undefined as never;
    expect(extraTools(s)).toEqual([]);
  });

  it.each([
    [undefined, true],
    [{ active: true, required: false }, false],
  ])("records or stops, given %j", (recording, on) => {
    vi.useFakeTimers();
    const { session, s } = fakeSession({
      state: { isConnected: true, isTmuxAttached: false, recording },
    });
    const tool = extraTools(s).find(({ key }) => key === "record")!;
    tool.run();
    expect(session.send).toHaveBeenCalledWith({
      type: "set_recording",
      data: { on },
    });
    vi.advanceTimersByTime(100);
    expect(session.handle.focus).toHaveBeenCalled();
  });

  it("runs each session tool", () => {
    const { session, s } = fakeSession({
      state: { isConnected: true, isTmuxAttached: true },
    });
    const tools = extraTools(s);
    expect(tools.map((tool) => tool.key)).toEqual([
      "zoomIn",
      "zoomOut",
      "record",
      "sendFile",
      "uploadImage",
      "pasteImage",
      "detachTmux",
      "plugin.run",
    ]);
    // The tools menu lines up an icon on every row.
    expect(tools.every((tool) => !!tool.icon)).toBe(true);
    const run = (key: string) => tools.find((tool) => tool.key === key)!.run();
    run("zoomIn");
    run("zoomOut");
    expect(session.changeFontSize.mock.calls).toEqual([[1], [-1]]);
    run("uploadImage");
    expect(mocks.pickImage).toHaveBeenCalledWith(s);
    run("pasteImage");
    expect(mocks.pasteImage).toHaveBeenCalledWith(s);
    run("detachTmux");
    expect(session.send).toHaveBeenCalledWith({ type: "tmux_detach" });
    run("plugin.run");
    expect(mocks.invokeAction).toHaveBeenCalledWith(
      "plugin.run",
      session.slotApi,
    );

    const clicked: HTMLInputElement[] = [];
    const click = vi
      .spyOn(HTMLInputElement.prototype, "click")
      .mockImplementation(function (this: HTMLInputElement) {
        clicked.push(this);
      });
    run("sendFile");
    const picker = clicked[0];
    expect(picker.type).toBe("file");
    expect(picker.multiple).toBe(true);
    const file = new File(["x"], "a.txt");
    Object.defineProperty(picker, "files", {
      value: [file],
      configurable: true,
    });
    picker.onchange!(new Event("change"));
    expect(mocks.uploadDropped).toHaveBeenCalledWith(s, [file]);
    Object.defineProperty(picker, "files", {
      value: null,
      configurable: true,
    });
    picker.onchange!(new Event("change"));
    expect(mocks.uploadDropped).toHaveBeenLastCalledWith(s, []);
    click.mockRestore();
  });
});

describe("createSlotApi", () => {
  it("exposes the host, buffer, commands and share target", () => {
    const { session, s } = fakeSession();
    const api = createSlotApi(s);
    expect(api.host).toBe(session.props.host);
    expect(api.getBufferText()).toContain("hello");
    expect(api.sessionId()).toBe("sess-1");
    api.openSidePanel("notes");
    expect(session.set).toHaveBeenCalledWith({
      dock: { id: "notes", props: {} },
    });
    api.openSidePanel("notes", { a: 1 });
    expect(session.set).toHaveBeenCalledWith({
      dock: { id: "notes", props: { a: 1 } },
    });
    api.runCommand("ls");
    expect(session.runCommand).toHaveBeenCalledWith("ls");
    expect(api.getShareTarget()).toEqual({
      hostId: 4,
      sessionId: "sess-1",
      protocol: "ssh",
      tabInstanceId: "tab-1",
      origin: "http://core",
    });
    session.props.isQuickConnect = true;
    expect(api.getShareTarget()).toBeNull();
  });
});

describe("createOverlayProps", () => {
  it("replays missed messages to a new listener", async () => {
    const { session, s } = fakeSession();
    const props = createOverlayProps(s, "#000");
    expect(props.backgroundColor).toBe("#000");
    expect(props.host).toBe(session.props.host);
    const listener = vi.fn();
    const off = props.subscribe(listener);
    await Promise.resolve();
    expect(listener.mock.calls).toEqual([
      [{ type: "a" }],
      [{ type: "participants" }],
    ]);
    off();
    expect(session.sessionListeners.size).toBe(0);
  });

  it("drops the replay when the listener leaves first", async () => {
    const { s } = fakeSession({ lastParticipants: null });
    const props = createOverlayProps(s, "#000");
    const listener = vi.fn();
    props.subscribe(listener)();
    await Promise.resolve();
    expect(listener).not.toHaveBeenCalled();

    const quiet = createOverlayProps(
      fakeSession({ connectMessages: undefined, lastParticipants: null }).s,
      "#fff",
    );
    const other = vi.fn();
    quiet.subscribe(other);
    await Promise.resolve();
    expect(other).not.toHaveBeenCalled();
  });

  it("holds the connect timeout, fails, disconnects and sends", () => {
    const { session, s, ws } = fakeSession();
    const props = createOverlayProps(s, "#000");
    props.holdConnectTimeout(true);
    props.holdConnectTimeout(true);
    expect(session.connectTimeoutHolds).toBe(2);
    expect(session.clearConnectTimer).toHaveBeenCalledTimes(2);
    props.holdConnectTimeout(false);
    props.holdConnectTimeout(false);
    props.holdConnectTimeout(false);
    expect(session.connectTimeoutHolds).toBe(0);
    props.fail("bad");
    expect(session.setError).toHaveBeenCalledWith("bad");
    expect(ws.close).toHaveBeenCalledTimes(1);
    props.disconnect();
    expect(ws.close).toHaveBeenCalledTimes(2);
    props.send("totp", { code: "1" });
    expect(session.send).toHaveBeenCalledWith({
      type: "totp",
      data: { code: "1" },
    });
    expect(props.connectPayload()).toEqual({
      hostId: 4,
      cols: 100,
      rows: 30,
      hostConfig: { id: 4 },
    });
    session.term = null as never;
    expect(props.connectPayload()).toMatchObject({ cols: 80, rows: 24 });
    expect(props.input).toBeDefined();
  });
});

describe("createSessionHandle", () => {
  it("forwards the simple calls", () => {
    const { session, s } = fakeSession();
    const handle = createSessionHandle(s);
    handle.disconnect();
    handle.reconnect();
    expect(session.disconnect).toHaveBeenCalled();
    expect(session.reconnect).toHaveBeenCalledTimes(1);
    expect(handle.isConnected()).toBe(true);
    expect(handle.connectedSince?.()).toBe(1234);
    handle.fit();
    expect(session.performFit).toHaveBeenCalledWith(false);
    handle.focus();
    expect(session.term.focus).toHaveBeenCalled();
    handle.sendInput("ls");
    expect(session.send).toHaveBeenCalledWith({ type: "input", data: "ls" });
    handle.typeInput?.("pwd");
    expect(session.sendUserInput).toHaveBeenCalledWith("pwd");
    const listener = vi.fn();
    const off = handle.subscribeOutput!(listener);
    expect(session.outputListeners.has(listener)).toBe(true);
    off();
    expect(session.outputListeners.has(listener)).toBe(false);
    handle.notifyResize();
    expect(session.scheduleNotify).toHaveBeenCalledWith(100, 30);
    handle.refresh();
    expect(session.hardRefresh).toHaveBeenCalledTimes(2);
    expect(handle.getApplicationCursorKeysMode()).toBe(true);
    expect(handle.extraTools!()).toHaveLength(7);
    expect(handle.getShareTarget!()).toMatchObject({ hostId: 4 });
    handle.openSidePanel!("notes");
    handle.openSidePanel!("notes", { b: 2 });
    expect(session.set).toHaveBeenLastCalledWith({
      dock: { id: "notes", props: { b: 2 } },
    });
    handle.openFileManager!();
    expect(session.send).toHaveBeenCalledWith({ type: "get_cwd" });
    expect(handle.getInputModes!()).toEqual({
      applicationCursor: true,
      bracketedPaste: true,
      backspace: "control-h",
    });
    expect(handle.isAtPasswordPrompt!()).toBe(true);
    handle.fillPassword!();
    expect(mocks.fillPassword).toHaveBeenCalledWith(s);
    expect(handle.readBufferLines!()).toEqual([
      expect.objectContaining({ text: "hello" }),
    ]);
    expect(handle.getSelection!()).toBe("sel");
    handle.revealLines!(3, 5);
    expect(session.term.scrollToLine).toHaveBeenCalledWith(3);
    expect(session.term.selectLines).toHaveBeenCalledWith(3, 5);
    handle.clearScrollback!();
    expect(session.term.clear).toHaveBeenCalled();
    handle.resetDisplay!();
    expect(session.term.reset).toHaveBeenCalled();
    handle.openTool!("watch");
    expect(session.set).toHaveBeenCalledWith({ showWatch: true });
  });

  it("falls back when there is no terminal", () => {
    const { session, s } = fakeSession({ term: null });
    session.env.config.backspaceMode = "normal";
    const handle = createSessionHandle(s);
    handle.notifyResize();
    expect(session.scheduleNotify).not.toHaveBeenCalled();
    expect(handle.getApplicationCursorKeysMode()).toBe(false);
    expect(handle.getInputModes!()).toEqual({
      applicationCursor: false,
      bracketedPaste: false,
      backspace: "normal",
    });
    expect(handle.readBufferLines!()).toEqual([]);
    expect(handle.getSelection!()).toBe("");
    expect(handle.reconnectIfDisconnected!()).toBe(false);
    session.state.isConnected = false;
    expect(handle.connectedSince?.()).toBeUndefined();
  });

  it("tells listeners only when connected or connecting changes", () => {
    const store = createStore({
      isConnected: false,
      isConnecting: true,
      title: "",
    });
    const { s } = fakeSession({ store });
    Object.defineProperty(s, "state", { get: () => store.get() });
    const handle = createSessionHandle(s);
    expect(handle.isConnecting()).toBe(true);
    const listener = vi.fn();
    const off = handle.subscribeConnection(listener);
    store.set({ title: "vim" });
    expect(listener).not.toHaveBeenCalled();
    store.set({ isConnected: true, isConnecting: false });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(handle.isConnected()).toBe(true);
    store.set({ isConnected: false });
    expect(listener).toHaveBeenCalledTimes(2);
    off();
    store.set({ isConnecting: true });
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("reconnects only an idle, dropped session", () => {
    const { session, s } = fakeSession();
    const handle = createSessionHandle(s);
    expect(handle.reconnectIfDisconnected!()).toBe(false);
    session.state.isConnected = false;
    for (const [key, value] of [
      ["stopped", true],
      ["connecting", true],
      ["isReconnecting", true],
      ["reconnectTimer", 5],
    ] as const) {
      const before = (session as Record<string, unknown>)[key];
      (session as Record<string, unknown>)[key] = value;
      expect(handle.reconnectIfDisconnected!()).toBe(false);
      (session as Record<string, unknown>)[key] = before;
    }
    expect(handle.reconnectIfDisconnected!()).toBe(true);
    expect(session.reconnect).toHaveBeenCalledTimes(1);
  });

  it("injects input only while open and notes watched tabs", () => {
    const { session, s, ws } = fakeSession();
    const handle = createSessionHandle(s);
    handle.injectInput!("x");
    expect(session.tracker.track).toHaveBeenCalledWith("x");
    expect(mocks.noteWatchInput).toHaveBeenCalledWith("tab-1");
    session.props.sessionTabId = undefined as never;
    handle.injectInput!("y");
    expect(mocks.noteWatchInput).toHaveBeenCalledTimes(1);
    ws.readyState = 3;
    handle.injectInput!("z");
    expect(session.tracker.track).toHaveBeenCalledTimes(2);
  });

  it("pastes, mirroring only after a confirm", async () => {
    const { session, s } = fakeSession();
    const handle = createSessionHandle(s);
    let mirrored: boolean | null = null;
    session.term.paste.mockImplementation(() => {
      mirrored = !session.suppressMirror;
    });
    await handle.paste!("a");
    expect(mirrored).toBe(false);
    expect(mocks.confirmPaste).not.toHaveBeenCalled();
    await handle.paste!("b", { mirror: true });
    expect(mirrored).toBe(true);
    mocks.confirmPaste.mockResolvedValueOnce(false);
    await handle.paste!("c", { mirror: true });
    expect(session.term.paste).toHaveBeenCalledTimes(2);
    session.term.paste.mockImplementationOnce(() => {
      throw Error("x");
    });
    await expect(handle.paste!("d")).rejects.toThrow("x");
    expect(session.suppressMirror).toBe(false);
  });

  it("measures the delay and gives up after a while", async () => {
    vi.useFakeTimers();
    const { session, s, ws } = fakeSession();
    const handle = createSessionHandle(s);
    const first = handle.delay!();
    expect(JSON.parse(ws.send.mock.calls[0][0])).toEqual({
      type: "ping",
      data: { id: 1 },
    });
    session.delayWaiters.get(1)!(12);
    expect(typeof (await first)).toBe("number");

    const none = handle.delay!();
    session.delayWaiters.get(2)!(null);
    expect(await none).toBeUndefined();

    const late = handle.delay!();
    vi.advanceTimersByTime(6100);
    expect(await late).toBeUndefined();
    expect(session.delayWaiters.has(3)).toBe(false);

    ws.readyState = 3;
    expect(await handle.delay!()).toBeUndefined();
  });

  it("asks the shell for its directory with a time limit", async () => {
    vi.useFakeTimers();
    const { session, s, ws } = fakeSession();
    const handle = createSessionHandle(s);
    const cwd = handle.getCwd!();
    expect(JSON.parse(ws.send.mock.calls[0][0])).toEqual({ type: "get_cwd" });
    session.cwdWaiters[0]("/srv");
    expect(await cwd).toBe("/srv");

    const late = handle.getCwd!();
    vi.advanceTimersByTime(4100);
    expect(await late).toBeNull();
    expect(session.cwdWaiters).toHaveLength(1);

    ws.readyState = 3;
    expect(await handle.getCwd!()).toBeNull();
    session.ws = null as never;
    expect(await handle.getCwd!()).toBeNull();
  });
});

describe("connectionDetails", () => {
  it("asks over the socket and gives up without an answer", async () => {
    vi.useFakeTimers();
    const { session, s, ws } = fakeSession();
    const handle = createSessionHandle(s) as unknown as {
      connectionDetails: () => Promise<unknown>;
    };
    const answered = handle.connectionDetails();
    expect(ws.send).toHaveBeenCalledWith(
      JSON.stringify({ type: "connection_details", data: { id: 1 } }),
    );
    session.detailsWaiters.get(1)!({ id: "abc" });
    await expect(answered).resolves.toEqual({ id: "abc" });

    const silent = handle.connectionDetails();
    vi.advanceTimersByTime(6000);
    await expect(silent).resolves.toBeNull();
    expect(session.detailsWaiters.has(2)).toBe(false);
  });

  it("is empty while not connected", async () => {
    const { s, ws } = fakeSession({
      state: { isConnected: false, isTmuxAttached: false },
    });
    const handle = createSessionHandle(s) as unknown as {
      connectionDetails: () => Promise<unknown>;
    };
    await expect(handle.connectionDetails()).resolves.toBeNull();
    expect(ws.send).not.toHaveBeenCalled();
  });
});
