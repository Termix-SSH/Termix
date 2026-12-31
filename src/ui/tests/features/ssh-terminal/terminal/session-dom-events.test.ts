import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  toast: { info: vi.fn() },
  touchSelection: vi.fn(),
  undoTouchSelection: vi.fn(),
  clipboard: {
    writeTextToClipboard: vi.fn(async () => {}),
    readTextFromClipboard: vi.fn(async () => "pasted"),
  },
  confirmPaste: vi.fn(async () => true),
  openFilesAtCwd: vi.fn(),
  uploadImage: vi.fn(async () => {}),
  contextMenu: vi.fn(),
  copyOnSelect: true,
  rightClick: "copyPaste",
  nativePaste: null as null | {
    text: (text: string) => void;
    file: (file: File) => void;
  },
  touchWheel: vi.fn(),
  undoTouchWheel: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock(
  "../../../../features/ssh-terminal/terminal/session/touch-selection",
  () => ({
    installTouchSelection: (
      el: HTMLElement,
      term: unknown,
      onMenu: (at: unknown) => void,
    ) => {
      mocks.touchSelection(el, term, onMenu);
      return mocks.undoTouchSelection;
    },
  }),
);
vi.mock("../../../../features/ssh-terminal/terminal/session/clipboard", () => ({
  sessionClipboard: () => mocks.clipboard,
  confirmPaste: mocks.confirmPaste,
}));
vi.mock(
  "../../../../features/ssh-terminal/terminal/session/session-handle",
  () => ({ openFilesAtCwd: mocks.openFilesAtCwd }),
);
vi.mock("../../../../features/ssh-terminal/terminal/session/uploads", () => ({
  uploadImage: mocks.uploadImage,
}));
vi.mock(
  "../../../../features/ssh-terminal/terminal/terminal-clipboard",
  () => ({
    createTerminalContextMenuHandler: (
      _term: unknown,
      _clip: unknown,
      options: { onCtrlClick?: () => void; onMenu: (at: unknown) => void },
    ) => {
      mocks.contextMenu(options);
      return () => {
        options.onCtrlClick?.();
        options.onMenu({ x: 1, y: 2 });
      };
    },
    getCopyOnSelect: () => mocks.copyOnSelect,
    getRightClickAction: () => mocks.rightClick,
  }),
);
vi.mock(
  "../../../../features/ssh-terminal/terminal/terminal-native-paste",
  () => ({
    createTerminalNativePasteHandler: (
      text: (text: string) => void,
      file: (file: File) => void,
    ) => {
      mocks.nativePaste = { text, file };
      return () => {};
    },
  }),
);
vi.mock(
  "../../../../features/ssh-terminal/terminal/touch-wheel-coordinator",
  () => ({
    installTouchWheelCoordinator: (...args: unknown[]) => {
      mocks.touchWheel(...args);
      return mocks.undoTouchWheel;
    },
  }),
);
vi.mock(
  "../../../../features/ssh-terminal/terminal/touch-input-settings-store",
  () => ({ loadTouchInputSettings: async () => ({ mode: "scroll" }) }),
);

import {
  installDomEvents,
  installWheel,
} from "../../../../features/ssh-terminal/terminal/session/dom-events";
import type { TerminalSession } from "../../../../features/ssh-terminal/terminal/session/terminal-session";
import { beginLayoutDrag, endLayoutDrag } from "@/lib/layout-drag";

type WheelHandler = (ev: WheelEvent) => boolean;

function fakeSession(extra: Record<string, unknown> = {}) {
  let wheel: WheelHandler | null = null;
  let selectionListener: (() => void) | null = null;
  const term = {
    attachCustomWheelEventHandler: (fn: WheelHandler) => {
      wheel = fn;
    },
    scrollLines: vi.fn(),
    buffer: { active: { type: "normal", baseY: 0, length: 24 } },
    modes: { mouseTrackingMode: "none" },
    selection: "",
    position: undefined as unknown,
    getSelection: () => term.selection,
    getSelectionPosition: () => term.position,
    onSelectionChange: (fn: () => void) => {
      selectionListener = fn;
      return { dispose: vi.fn() };
    },
    paste: vi.fn(),
  };
  const session = {
    term,
    env: { config: { fastScrollSensitivity: 5 }, api: {} },
    props: { isVisible: true, onOpenFileManager: vi.fn() },
    ws: { readyState: 1 },
    set: vi.fn(),
    send: vi.fn(),
    sendUserInput: vi.fn(),
    changeFontSize: vi.fn(),
    performFit: vi.fn(),
    t: (key: string) => key,
    tmuxSessionName: null as string | null,
    tmuxCopyHintShown: false,
    fullCopy: null as unknown,
    captureRequest: null as unknown,
    ...extra,
  };
  return {
    session,
    s: session as unknown as TerminalSession,
    term,
    wheel: (init: WheelEventInit) => wheel!(new WheelEvent("wheel", init)),
    selectionChanged: () => selectionListener!(),
  };
}

let observers: Array<{ cb: () => void; disconnect: () => void }> = [];
class FakeObserver {
  disconnect = vi.fn();
  constructor(public cb: () => void) {
    observers.push(this);
  }
  observe() {}
}

beforeEach(() => {
  vi.useFakeTimers();
  observers = [];
  vi.stubGlobal("ResizeObserver", FakeObserver);
  mocks.copyOnSelect = true;
  mocks.rightClick = "copyPaste";
  for (const fn of [
    mocks.toast.info,
    mocks.touchSelection,
    mocks.undoTouchSelection,
    mocks.clipboard.writeTextToClipboard,
    mocks.confirmPaste,
    mocks.openFilesAtCwd,
    mocks.uploadImage,
    mocks.touchWheel,
    mocks.undoTouchWheel,
  ])
    fn.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("installWheel", () => {
  it("does nothing without a terminal", () => {
    const undo = installWheel({ term: null } as unknown as TerminalSession);
    expect(() => undo()).not.toThrow();
  });

  it("zooms with ctrl and scrolls fast with the modifier", () => {
    const f = fakeSession();
    f.session.env.config = {
      fastScrollSensitivity: 5,
      fastScrollModifier: "alt",
    } as never;
    installWheel(f.s);
    expect(f.wheel({ deltaY: -100, ctrlKey: true })).toBe(false);
    expect(f.session.changeFontSize).toHaveBeenCalledWith(1);
    vi.advanceTimersByTime(300);
    expect(f.wheel({ deltaY: 100, ctrlKey: true })).toBe(false);
    expect(f.session.changeFontSize).toHaveBeenCalledWith(-1);
    vi.advanceTimersByTime(300);
    expect(f.wheel({ deltaY: 200, altKey: true })).toBe(false);
    expect(f.term.scrollLines).toHaveBeenCalledWith(10);
    expect(f.wheel({ deltaY: -100, altKey: true })).toBe(false);
    expect(f.term.scrollLines).toHaveBeenCalledWith(-5);
  });

  it("uses five lines per notch when no sensitivity is set", () => {
    const f = fakeSession();
    f.session.env.config = { fastScrollModifier: "shift" } as never;
    installWheel(f.s);
    f.wheel({ deltaY: 100, shiftKey: true });
    expect(f.term.scrollLines).toHaveBeenCalledWith(5);
  });

  it("asks tmux to scroll its history in one batch", () => {
    const f = fakeSession({ tmuxSessionName: "main" });
    f.term.buffer.active.type = "alternate";
    const undo = installWheel(f.s);
    expect(f.wheel({ deltaY: -40 })).toBe(false);
    expect(f.wheel({ deltaY: -80 })).toBe(false);
    vi.advanceTimersByTime(60);
    expect(f.session.send).toHaveBeenCalledWith({
      type: "tmux_scroll",
      data: { sessionName: "main", direction: "up", lines: 9 },
    });
    f.wheel({ deltaY: 40, deltaMode: 1 });
    vi.advanceTimersByTime(60);
    expect(f.session.send).toHaveBeenLastCalledWith({
      type: "tmux_scroll",
      data: { sessionName: "main", direction: "down", lines: 120 },
    });
    // Moves that cancel out send nothing.
    f.wheel({ deltaY: 40 });
    f.wheel({ deltaY: -40 });
    vi.advanceTimersByTime(60);
    expect(f.session.send).toHaveBeenCalledTimes(2);
    f.wheel({ deltaY: 40 });
    undo();
    vi.advanceTimersByTime(60);
    expect(f.session.send).toHaveBeenCalledTimes(2);
  });

  it("falls back to the tmux session from props", () => {
    const f = fakeSession({
      props: { isVisible: true, tmuxSession: "fromprops" },
    });
    f.term.buffer.active.type = "alternate";
    installWheel(f.s);
    f.wheel({ deltaY: 100 });
    vi.advanceTimersByTime(60);
    expect(f.session.send.mock.calls[0][0].data.sessionName).toBe("fromprops");
  });

  it("keeps the page still when there is nothing to scroll", () => {
    const f = fakeSession();
    installWheel(f.s);
    expect(f.wheel({ deltaY: 100 })).toBe(false);
    f.term.buffer.active.baseY = 10;
    expect(f.wheel({ deltaY: 100 })).toBe(true);
    f.term.buffer.active.baseY = 0;
    f.term.modes.mouseTrackingMode = "any";
    expect(f.wheel({ deltaY: 100 })).toBe(true);
  });

  it("lets the wheel through for the active tmux placeholder", () => {
    const f = fakeSession({ tmuxSessionName: "(active)" });
    f.term.buffer.active.type = "alternate";
    installWheel(f.s);
    expect(f.wheel({ deltaY: 100 })).toBe(true);
    vi.advanceTimersByTime(60);
    expect(f.session.send).not.toHaveBeenCalled();
  });
});

function setup(extra: Record<string, unknown> = {}) {
  const f = fakeSession(extra);
  const parent = document.createElement("div");
  const element = document.createElement("div");
  parent.appendChild(element);
  document.body.appendChild(parent);
  const undo = installDomEvents(f.s, element);
  return { ...f, element, undo };
}

function touch(type: string, points: Array<[number, number]>) {
  const event = new Event(type, { cancelable: true }) as TouchEvent;
  Object.defineProperty(event, "touches", {
    value: points.map(([clientX, clientY]) => ({ clientX, clientY })),
  });
  return event;
}

describe("installDomEvents", () => {
  it("does nothing without a terminal", () => {
    const undo = installDomEvents(
      { term: null } as unknown as TerminalSession,
      document.createElement("div"),
    );
    expect(() => undo()).not.toThrow();
  });

  it("pinches to zoom", () => {
    const f = setup();
    f.element.dispatchEvent(
      touch("touchstart", [
        [0, 0],
        [100, 0],
      ]),
    );
    const small = touch("touchmove", [
      [0, 0],
      [105, 0],
    ]);
    f.element.dispatchEvent(small);
    expect(small.defaultPrevented).toBe(true);
    expect(f.session.changeFontSize).not.toHaveBeenCalled();
    f.element.dispatchEvent(
      touch("touchmove", [
        [0, 0],
        [150, 0],
      ]),
    );
    expect(f.session.changeFontSize).toHaveBeenCalledWith(1);
    f.element.dispatchEvent(
      touch("touchmove", [
        [0, 0],
        [100, 0],
      ]),
    );
    expect(f.session.changeFontSize).toHaveBeenCalledWith(-1);
    f.element.dispatchEvent(touch("touchend", []));
    f.element.dispatchEvent(
      touch("touchmove", [
        [0, 0],
        [300, 0],
      ]),
    );
    expect(f.session.changeFontSize).toHaveBeenCalledTimes(2);
    f.element.dispatchEvent(touch("touchstart", [[0, 0]]));
    f.element.dispatchEvent(touch("touchcancel", []));
    f.element.dispatchEvent(touch("touchmove", [[0, 0]]));
    expect(f.session.changeFontSize).toHaveBeenCalledTimes(2);
  });

  it("opens the menu and files from the context menu", () => {
    const f = setup();
    f.element.dispatchEvent(new MouseEvent("contextmenu"));
    expect(mocks.openFilesAtCwd).toHaveBeenCalledWith(f.s);
    expect(f.session.set).toHaveBeenCalledWith({ menuAt: { x: 1, y: 2 } });
    const onMenu = mocks.touchSelection.mock.calls[0][2];
    onMenu({ x: 5, y: 6 });
    expect(f.session.set).toHaveBeenCalledWith({ menuAt: { x: 5, y: 6 } });
  });

  it("has no ctrl click without a file manager", () => {
    setup({ props: { isVisible: true } });
    expect(mocks.contextMenu.mock.calls.at(-1)![0].onCtrlClick).toBeUndefined();
  });

  it("asks tmux for the full history when the whole screen is selected", () => {
    const f = setup({ tmuxSessionName: "main" });
    f.term.buffer.active.type = "alternate";
    f.term.position = { start: { x: 0, y: 0 }, end: { x: 80, y: 23 } };
    f.term.selection = "screen";
    f.selectionChanged();
    expect(f.session.send).toHaveBeenCalledWith({
      type: "tmux_capture",
      data: { requestId: 1, sessionName: "main" },
    });
    // The same selection again is already asked for.
    f.selectionChanged();
    expect(f.session.send).toHaveBeenCalledTimes(1);

    // A finished full copy that still matches stays.
    f.session.fullCopy = { selection: "screen", text: "all" };
    f.session.captureRequest = null;
    f.selectionChanged();
    expect(f.session.send).toHaveBeenCalledTimes(1);

    // A new selection drops the old full copy.
    f.term.selection = "other";
    f.session.ws = { readyState: 3 };
    f.selectionChanged();
    expect(f.session.fullCopy).toBeNull();
    expect(f.session.send).toHaveBeenCalledTimes(1);

    f.term.selection = "";
    f.selectionChanged();
    f.term.selection = "part";
    f.term.buffer.active.type = "normal";
    f.session.ws = { readyState: 1 };
    f.selectionChanged();
    expect(f.session.send).toHaveBeenCalledTimes(1);
  });

  it("copies the full tmux history instead of the visible part", () => {
    const f = setup();
    f.term.selection = "screen";
    const plain = new Event("copy", { cancelable: true }) as ClipboardEvent;
    Object.defineProperty(plain, "clipboardData", {
      value: { setData: vi.fn() },
    });
    f.element.dispatchEvent(plain);
    expect(plain.defaultPrevented).toBe(false);

    f.session.fullCopy = { selection: "screen", text: "all of it" };
    const full = new Event("copy", { cancelable: true }) as ClipboardEvent;
    const setData = vi.fn();
    Object.defineProperty(full, "clipboardData", { value: { setData } });
    f.element.dispatchEvent(full);
    expect(setData).toHaveBeenCalledWith("text/plain", "all of it");
    expect(full.defaultPrevented).toBe(true);
  });

  it("copies on select and pastes on middle click", async () => {
    const f = setup();
    f.term.selection = "picked";
    f.element.dispatchEvent(
      new MouseEvent("mouseup", { button: 0, bubbles: true }),
    );
    expect(mocks.clipboard.writeTextToClipboard).toHaveBeenCalledWith("picked");

    const middle = new MouseEvent("auxclick", { button: 1, cancelable: true });
    f.element.dispatchEvent(middle);
    expect(middle.defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(f.term.paste).toHaveBeenCalledWith("pasted"));

    mocks.clipboard.readTextFromClipboard.mockResolvedValueOnce("");
    f.element.dispatchEvent(new MouseEvent("auxclick", { button: 1 }));
    await Promise.resolve();
    expect(f.term.paste).toHaveBeenCalledTimes(1);

    f.element.dispatchEvent(new MouseEvent("auxclick", { button: 2 }));
    mocks.rightClick = "native";
    f.element.dispatchEvent(new MouseEvent("auxclick", { button: 1 }));
    mocks.rightClick = "copyPaste";
    mocks.copyOnSelect = false;
    f.element.dispatchEvent(new MouseEvent("auxclick", { button: 1 }));
    f.element.dispatchEvent(
      new MouseEvent("mouseup", { button: 0, bubbles: true }),
    );
    expect(mocks.clipboard.writeTextToClipboard).toHaveBeenCalledTimes(1);
  });

  it("copies a selection when the button is let go outside the terminal", () => {
    const f = setup();
    f.term.selection = "picked";
    const letGo = () =>
      document.body.dispatchEvent(
        new MouseEvent("mouseup", { button: 0, bubbles: true }),
      );
    letGo();
    expect(mocks.clipboard.writeTextToClipboard).not.toHaveBeenCalled();
    f.element.dispatchEvent(new MouseEvent("mousedown", { button: 0 }));
    letGo();
    letGo();
    expect(mocks.clipboard.writeTextToClipboard).toHaveBeenCalledTimes(1);
    expect(mocks.clipboard.writeTextToClipboard).toHaveBeenCalledWith("picked");
    f.element.dispatchEvent(new MouseEvent("mousedown", { button: 0 }));
    f.undo();
    letGo();
    expect(mocks.clipboard.writeTextToClipboard).toHaveBeenCalledTimes(1);
  });

  it("pastes text after confirming and uploads pasted images", async () => {
    const f = setup();
    mocks.nativePaste!.text("ls");
    await vi.waitFor(() => expect(f.term.paste).toHaveBeenCalledWith("ls"));
    mocks.confirmPaste.mockResolvedValueOnce(false);
    mocks.nativePaste!.text("rm");
    await Promise.resolve();
    await Promise.resolve();
    expect(f.term.paste).toHaveBeenCalledTimes(1);
    const file = new File(["x"], "a.png");
    mocks.nativePaste!.file(file);
    expect(mocks.uploadImage).toHaveBeenCalledWith(f.s, file, "clipboard");
  });

  it("shows the tmux copy hint once on the first drag", () => {
    const f = setup({ tmuxSessionName: "main" });
    f.element.dispatchEvent(new MouseEvent("mousemove"));
    expect(mocks.toast.info).not.toHaveBeenCalled();
    f.element.dispatchEvent(new MouseEvent("mousedown", { button: 0 }));
    f.element.dispatchEvent(new MouseEvent("mousemove"));
    expect(mocks.toast.info).toHaveBeenCalledWith("terminal.tmuxCopyHint", {
      duration: 8000,
    });
    f.element.dispatchEvent(new MouseEvent("mousedown", { button: 0 }));
    f.element.dispatchEvent(new MouseEvent("mousemove"));
    f.element.dispatchEvent(new MouseEvent("mousedown", { button: 2 }));
    f.element.dispatchEvent(
      new MouseEvent("mouseup", { button: 2, bubbles: true }),
    );
    expect(mocks.toast.info).toHaveBeenCalledTimes(1);
  });

  it("sends ctrl h for backspace when asked and keeps tab inside", () => {
    const f = setup();
    const plain = new KeyboardEvent("keydown", {
      key: "Backspace",
      cancelable: true,
    });
    f.element.dispatchEvent(plain);
    expect(f.session.sendUserInput).not.toHaveBeenCalled();
    f.session.env.config = { backspaceMode: "control-h" } as never;
    const ctrlH = new KeyboardEvent("keydown", {
      key: "Backspace",
      cancelable: true,
    });
    f.element.dispatchEvent(ctrlH);
    expect(f.session.sendUserInput).toHaveBeenCalledWith("\x08");
    expect(ctrlH.defaultPrevented).toBe(true);
    f.element.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Backspace", ctrlKey: true }),
    );
    f.element.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
    expect(f.session.sendUserInput).toHaveBeenCalledTimes(1);

    const tab = new KeyboardEvent("keydown", {
      key: "Tab",
      code: "Tab",
      cancelable: true,
    });
    f.element.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
  });

  it("fits after a resize only while visible", () => {
    const f = setup();
    const observer = observers[0];
    observer.cb();
    observer.cb();
    vi.advanceTimersByTime(60);
    expect(f.session.performFit).toHaveBeenCalledTimes(1);
    f.session.props.isVisible = false;
    observer.cb();
    vi.advanceTimersByTime(60);
    expect(f.session.performFit).toHaveBeenCalledTimes(1);
    f.session.props.isVisible = true;
    observer.cb();
    f.session.props.isVisible = false;
    vi.advanceTimersByTime(60);
    expect(f.session.performFit).toHaveBeenCalledTimes(1);
  });

  it("waits with its fit while a pane line is dragged, then fits once", () => {
    const f = setup();
    const observer = observers[0];
    beginLayoutDrag();
    observer.cb();
    observer.cb();
    vi.advanceTimersByTime(60);
    expect(f.session.performFit).not.toHaveBeenCalled();
    endLayoutDrag();
    expect(f.session.performFit).toHaveBeenCalledTimes(1);
    f.session.props.isVisible = false;
    beginLayoutDrag();
    endLayoutDrag();
    expect(f.session.performFit).toHaveBeenCalledTimes(1);
  });

  it("installs touch scrolling and undoes everything", async () => {
    const f = setup();
    await vi.waitFor(() => expect(mocks.touchWheel).toHaveBeenCalled());
    observers[0].cb();
    f.undo();
    expect(mocks.undoTouchWheel).toHaveBeenCalled();
    expect(mocks.undoTouchSelection).toHaveBeenCalled();
    expect(observers[0].disconnect).toHaveBeenCalled();
    f.element.dispatchEvent(new MouseEvent("mousedown", { button: 0 }));
    expect(f.session.set).not.toHaveBeenCalled();
  });

  it("skips touch scrolling when undone before settings load", async () => {
    const f = setup();
    f.undo();
    await Promise.resolve();
    await Promise.resolve();
    expect(mocks.touchWheel).not.toHaveBeenCalled();
  });
});
