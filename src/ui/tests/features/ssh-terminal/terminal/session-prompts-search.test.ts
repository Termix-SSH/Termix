import { afterEach, describe, expect, it, vi } from "vitest";
import { Terminal } from "@xterm/xterm";
import { fixture } from "./session-fixture";
import {
  answerHostKey,
  cancelAuthPrompt,
  cancelBrowserCheck,
  cancelBrowserSignIn,
  cancelMfa,
  cancelTmuxPicker,
  continueBrowserSignIn,
  newTmuxSession,
  openBrowserCheck,
  openBrowserSignIn,
  pickTmuxSession,
  submitAuth,
  submitMfa,
  submitPassphrase,
} from "../../../../features/ssh-terminal/terminal/session/prompt-actions";
import { installTouchSelection } from "../../../../features/ssh-terminal/terminal/session/touch-selection";

const search = vi.hoisted(() => {
  const instances: Array<Record<string, ReturnType<typeof vi.fn>>> = [];
  let emit: (e: {
    resultIndex: number;
    resultCount: number;
  }) => void = () => {};
  class SearchAddon {
    findNext = vi.fn();
    findPrevious = vi.fn();
    clearDecorations = vi.fn();
    dispose = vi.fn();
    activate = vi.fn();
    onDidChangeResults = vi.fn((fn: typeof emit) => {
      emit = fn;
      return { dispose: vi.fn() };
    });
    constructor() {
      instances.push(this as never);
    }
  }
  return { SearchAddon, instances, emit: (e: never) => emit(e) };
});
vi.mock("@xterm/addon-search", () => ({ SearchAddon: search.SearchAddon }));

const sent = (socket: { send: ReturnType<typeof vi.fn> }) =>
  socket.send.mock.calls.map((call) => JSON.parse(call[0] as string));

afterEach(() => {
  search.instances.length = 0;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("sign in prompts", () => {
  it("sends a code and closes the prompt", () => {
    const { session, socket } = fixture();
    submitMfa(session, "123");
    expect(socket.send).not.toHaveBeenCalled();
    session.set({
      mfa: {
        prompt: "Code",
        mode: "totp",
        isPassword: false,
        waiting: false,
        retry: false,
      },
    });
    submitMfa(session, "");
    expect(socket.send).not.toHaveBeenCalled();
    submitMfa(session, "123456");
    expect(sent(socket)).toEqual([
      { type: "totp_response", data: { code: "123456" } },
    ]);
    expect(session.state.mfa).toBeNull();
  });

  it("keeps a push prompt waiting", () => {
    const { session, socket } = fixture();
    session.set({
      mfa: {
        prompt: "Push",
        mode: "push",
        isPassword: true,
        waiting: false,
        retry: false,
      },
    });
    submitMfa(session, "");
    expect(sent(socket)[0].type).toBe("password_response");
    expect(session.state.mfa?.waiting).toBe(true);
  });

  it("closes the tab when a prompt is cancelled", () => {
    const { session, close } = fixture();
    cancelMfa(session);
    cancelBrowserSignIn(session);
    session.set({ authDialog: "required" });
    cancelAuthPrompt(session, "authDialog");
    expect(session.state.authDialog).toBeNull();
    session.set({ passphrase: true });
    cancelAuthPrompt(session, "passphrase");
    expect(session.state.passphrase).toBe(false);
    expect(close).toHaveBeenCalledTimes(4);
  });

  it("continues and opens a browser sign in", () => {
    const { session, socket } = fixture();
    continueBrowserSignIn(session);
    expect(socket.send).not.toHaveBeenCalled();
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    openBrowserSignIn(session);
    expect(open).not.toHaveBeenCalled();
    session.set({
      browserSignIn: {
        id: "opkssh",
        label: "OpenPubkey",
        url: "https://login.example.com/x",
        code: "",
      },
    });
    openBrowserSignIn(session);
    expect(open).toHaveBeenCalledWith(
      "https://login.example.com/x",
      "_blank",
      "noopener,noreferrer",
    );
    continueBrowserSignIn(session);
    expect(sent(socket)).toEqual([{ type: "opkssh_auth_continue", data: {} }]);
    expect(session.state.browserSignIn).toBeNull();
  });

  it("opens the check link, then waits, or cancels the check", () => {
    const { session, socket, close } = fixture();
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    openBrowserCheck(session);
    expect(open).not.toHaveBeenCalled();
    session.set({
      browserCheck: {
        type: "tailscale",
        url: "https://login.tailscale.com/a/abc",
        message: "",
        waiting: false,
      },
    });
    openBrowserCheck(session);
    expect(open).toHaveBeenCalledWith(
      "https://login.tailscale.com/a/abc",
      "_blank",
      "noopener,noreferrer",
    );
    expect(session.state.browserCheck?.waiting).toBe(true);
    cancelBrowserCheck(session);
    expect(session.state.browserCheck).toBeNull();
    expect(session.shouldNotReconnect).toBe(true);
    expect(socket.close).toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
  });

  it("reconnects with a password, key or passphrase", () => {
    const { session, socket } = fixture();
    session.set({ authDialog: "required" });
    submitAuth(session, { password: "pw" });
    expect(session.state).toMatchObject({
      authDialog: null,
      isConnecting: true,
    });
    submitPassphrase(session, "phrase");
    const [withPassword, withPhrase] = sent(socket);
    expect(withPassword.type).toBe("reconnect_with_credentials");
    expect(withPassword.data).toMatchObject({
      cols: 80,
      rows: 24,
      password: "pw",
      hostConfig: { ip: "localhost", password: "pw" },
    });
    expect(withPhrase.data.hostConfig.keyPassword).toBe("phrase");
    submitAuth(session, { sshKey: "KEY" });
    expect(sent(socket)[2].data.hostConfig.key).toBe("KEY");

    session.term = null;
    session.set({ passphrase: true });
    submitPassphrase(session, "x");
    expect(session.state.passphrase).toBe(true);
  });

  it("answers the host key question", () => {
    const { session, socket } = fixture();
    session.set({ hostKey: { scenario: "new", data: {} } });
    answerHostKey(session, true);
    expect(session.state.hostKey).toBeNull();
    answerHostKey(session, false);
    expect(sent(socket).map((m) => m.data.action)).toEqual([
      "accept",
      "reject",
    ]);
    expect(session.state.connectionError).toBe("terminal.hostKeyRejected");
  });

  it("picks, starts or skips a tmux session", () => {
    vi.useFakeTimers();
    const { session, socket, term } = fixture();
    const focus = vi.spyOn(term, "focus");
    session.set({
      tmuxPicker: [
        {
          name: "work",
          created: 5,
          lastActivity: 0,
          windows: 1,
          attachedClients: 0,
        },
      ],
    });
    pickTmuxSession(session, "work");
    expect(session.tmuxReattach).toEqual({ name: "work", created: 5 });
    pickTmuxSession(session, "gone");
    expect(session.tmuxReattach).toBeNull();
    newTmuxSession(session);
    vi.runAllTimers();
    expect(focus).toHaveBeenCalled();
    expect(sent(socket).map((m) => m.data.sessionName)).toEqual([
      "work",
      "gone",
      "",
    ]);
    session.tmuxReattach = { name: "x", created: 1 };
    cancelTmuxPicker(session);
    expect(session.tmuxReattach).toBeNull();
  });
});

describe("terminal search", () => {
  it("loads the addon once and searches with the options", async () => {
    const { session } = fixture();
    session.search.open();
    await vi.waitFor(() => expect(search.instances).toHaveLength(1));
    expect(session.state.showSearch).toBe(true);
    session.search.setQuery("err");
    await vi.waitFor(() =>
      expect(search.instances[0].findNext).toHaveBeenCalledWith(
        "err",
        expect.objectContaining({ incremental: true }),
      ),
    );
    session.search.run("previous");
    await vi.waitFor(() =>
      expect(search.instances[0].findPrevious).toHaveBeenCalledWith(
        "err",
        expect.objectContaining({ incremental: false }),
      ),
    );
    session.search.toggle("searchRegex");
    expect(session.state.searchRegex).toBe(true);
    search.emit({ resultIndex: 2, resultCount: 7 } as never);
    expect(session.state.searchResultCount).toBe(7);
    session.search.open(true);
    expect(session.state.searchAll).toBe(true);
    expect(search.instances).toHaveLength(1);

    session.search.setQuery("");
    expect(search.instances[0].clearDecorations).toHaveBeenCalled();
    expect(session.state.searchResultIndex).toBe(-1);
    session.search.close();
    expect(session.state.showSearch).toBe(false);
    session.search.dispose();
    session.search.run("next", "again");
    await vi.waitFor(() => expect(search.instances).toHaveLength(2));
  });

  it("does nothing without a query or a terminal", async () => {
    const { session } = fixture();
    session.search.run("next");
    session.term = null;
    session.search.open();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(search.instances).toHaveLength(0);
  });
});

describe("touch selection", () => {
  function touch(type: string, x: number, y: number, count = 1) {
    const point = { clientX: x, clientY: y };
    const event = new Event(type, { cancelable: true }) as TouchEvent;
    Object.defineProperty(event, "touches", {
      value: type === "touchend" ? [] : Array(count).fill(point),
    });
    Object.defineProperty(event, "changedTouches", { value: [point] });
    return event;
  }

  function setUp() {
    vi.useFakeTimers();
    const element = document.createElement("div");
    const screen = document.createElement("div");
    screen.className = "xterm-screen";
    element.appendChild(screen);
    screen.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 800, height: 240 }) as DOMRect;
    const term = new Terminal({ cols: 80, rows: 24 });
    Object.defineProperty(term, "element", { value: element });
    const selectLines = vi
      .spyOn(term, "selectLines")
      .mockImplementation(() => {});
    const select = vi.spyOn(term, "select").mockImplementation(() => {});
    const has = vi.spyOn(term, "hasSelection").mockReturnValue(true);
    const openMenu = vi.fn();
    const off = installTouchSelection(element, term, openMenu);
    return { element, term, selectLines, select, has, openMenu, off };
  }

  it("selects a row on hold and a range on drag, then opens the menu", () => {
    const { element, selectLines, select, openMenu, off } = setUp();
    element.dispatchEvent(touch("touchstart", 15, 15));
    vi.advanceTimersByTime(500);
    expect(selectLines).toHaveBeenCalledWith(1, 1);
    const move = touch("touchmove", 55, 35);
    element.dispatchEvent(move);
    expect(move.defaultPrevented).toBe(true);
    expect(select).toHaveBeenCalledWith(1, 1, 165);
    const menu = new Event("contextmenu", { cancelable: true });
    element.dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(true);
    element.dispatchEvent(touch("touchend", 55, 35));
    expect(openMenu).toHaveBeenCalledWith({ x: 55, y: 35 });
    off();
  });

  it("gives up when the finger moves before the hold or two fingers touch", () => {
    const { element, selectLines, openMenu } = setUp();
    element.dispatchEvent(touch("touchstart", 15, 15));
    element.dispatchEvent(touch("touchmove", 60, 60));
    vi.advanceTimersByTime(600);
    expect(selectLines).not.toHaveBeenCalled();
    element.dispatchEvent(touch("touchmove", 60, 60));
    element.dispatchEvent(touch("touchstart", 15, 15, 2));
    vi.advanceTimersByTime(600);
    element.dispatchEvent(touch("touchend", 15, 15));
    element.dispatchEvent(new Event("touchcancel"));
    expect(selectLines).not.toHaveBeenCalled();
    expect(openMenu).not.toHaveBeenCalled();
    const menu = new Event("contextmenu", { cancelable: true });
    element.dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(false);
  });

  it("does nothing when the screen has no size", () => {
    const { element, term, selectLines } = setUp();
    (
      term.element!.querySelector(".xterm-screen") as HTMLElement
    ).getBoundingClientRect = () => ({ width: 0, height: 0 }) as DOMRect;
    element.dispatchEvent(touch("touchstart", 15, 15));
    vi.advanceTimersByTime(500);
    expect(selectLines).not.toHaveBeenCalled();
  });
});
