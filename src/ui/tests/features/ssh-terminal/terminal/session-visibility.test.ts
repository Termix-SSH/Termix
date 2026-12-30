import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getCustomKeybindings: vi.fn(async () => []),
  logActivity: vi.fn(async () => {}),
}));
vi.mock(
  "../../../../features/ssh-terminal/terminal-api",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    getCommandHistory: vi.fn(async () => []),
    saveCommandToHistory: vi.fn(async () => {}),
  }),
);
vi.mock(
  "../../../../features/ssh-terminal/terminal/terminal-renderers",
  () => ({ loadRendererAddons: () => ({ dispose: vi.fn() }) }),
);

import { TerminalSession } from "../../../../features/ssh-terminal/terminal/session/terminal-session";
import type {
  SessionEnv,
  SessionProps,
} from "../../../../features/ssh-terminal/terminal/session/session-types";
import { DEFAULT_TERMINAL_CONFIG } from "../../../../features/ssh-terminal/look/terminal-themes";

const env = {
  t: (key: string) => key,
  config: { ...DEFAULT_TERMINAL_CONFIG },
  user: {},
  addLog: vi.fn(),
  confirm: vi.fn(async () => false),
  savedHosts: [],
  toolButtons: [],
  dockIds: [],
  api: {},
} as unknown as SessionEnv;

function props(isVisible: boolean): SessionProps {
  return {
    hostConfig: { id: 4, ip: "10.0.0.4", username: "ada", port: 22 },
    isVisible,
    isQuickConnect: false,
    disableAutoFocus: true,
    splitScreen: false,
    sessionTabId: "tab-1",
  } as unknown as SessionProps;
}

let sessions: TerminalSession[] = [];
let renderListeners: Array<() => void> = [];

function open(visible: boolean) {
  const s = new TerminalSession(props(visible), env);
  sessions.push(s);
  vi.spyOn(s, "autoConnect").mockImplementation(() => {});
  const parent = document.createElement("div");
  const element = document.createElement("div");
  parent.appendChild(element);
  document.body.appendChild(parent);
  s.open(element);
  const term = s.term!;
  Object.defineProperty(term, "onRender", {
    configurable: true,
    value: (listener: () => void) => {
      renderListeners.push(listener);
      return {
        dispose: () => {
          renderListeners = renderListeners.filter((l) => l !== listener);
        },
      };
    },
  });
  const atlas = vi.spyOn(term, "clearTextureAtlas");
  const refresh = vi.spyOn(term, "refresh");
  const fit = vi.spyOn(s, "performFit");
  return { s, term, atlas, refresh, fit };
}

beforeEach(() => {
  sessions = [];
  renderListeners = [];
  vi.useFakeTimers();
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
});

afterEach(() => {
  for (const s of sessions) s.dispose();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("showing a terminal again", () => {
  it("hides the canvas until a full redraw with a fresh texture lands", () => {
    const { s, term, atlas, refresh, fit } = open(true);
    s.update(props(false), env);
    expect(s.state.isRepainting).toBe(false);

    s.update(props(true), env);
    expect(s.state.isRepainting).toBe(true);
    expect(atlas).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledWith(0, term.rows - 1);
    expect(fit).toHaveBeenCalled();

    expect(renderListeners).toHaveLength(1);
    renderListeners[0]();
    expect(s.state.isRepainting).toBe(false);
    expect(renderListeners).toHaveLength(0);
  });

  it("shows the canvas anyway when no render comes", () => {
    const { s } = open(true);
    s.update(props(false), env);
    s.update(props(true), env);
    expect(s.state.isRepainting).toBe(true);
    vi.advanceTimersByTime(260);
    expect(s.state.isRepainting).toBe(false);
    expect(renderListeners).toHaveLength(0);
  });

  it("redraws a terminal that was opened in a background tab", () => {
    const { s, atlas } = open(false);
    s.update(props(true), env);
    expect(s.state.isRepainting).toBe(true);
    expect(atlas).toHaveBeenCalledTimes(1);
  });

  it("does not redraw while it stays on screen", () => {
    const { s, atlas } = open(true);
    s.update({ ...props(true), splitScreen: true }, env);
    s.set({ isConnecting: true });
    s.set({ isConnecting: false });
    expect(atlas).not.toHaveBeenCalled();
    expect(s.state.isRepainting).toBe(false);
  });

  it("starts one wait at a time and stops waiting when closed", () => {
    const { s } = open(true);
    s.update(props(false), env);
    s.update(props(true), env);
    s.update(props(false), env);
    s.update(props(true), env);
    expect(renderListeners).toHaveLength(1);
    s.dispose();
    expect(renderListeners).toHaveLength(0);
    vi.advanceTimersByTime(300);
  });
});

describe("focus once connected", () => {
  function connect() {
    const { s, term } = open(true);
    s.update({ ...props(true), disableAutoFocus: false }, env);
    vi.advanceTimersByTime(60);
    s.set({ isConnecting: true });
    const focus = vi.spyOn(term, "focus");
    return { s, focus };
  }

  it("moves into the terminal", () => {
    const { s, focus } = connect();
    s.set({ isConnecting: false });
    vi.advanceTimersByTime(60);
    expect(focus).toHaveBeenCalled();
  });

  it.each(["menu", "dialog"])("leaves an open %s alone", (role) => {
    const { s, focus } = connect();
    const box = document.createElement("div");
    box.setAttribute("role", role);
    const item = box.appendChild(document.createElement("button"));
    document.body.append(box);
    item.focus();
    s.set({ isConnecting: false });
    vi.advanceTimersByTime(60);
    expect(focus).not.toHaveBeenCalled();
    box.remove();
  });

  it("leaves a field someone moved to while connecting alone", () => {
    const { s, focus } = connect();
    const field = document.body.appendChild(document.createElement("input"));
    field.focus();
    s.set({ isConnecting: false });
    vi.advanceTimersByTime(60);
    expect(focus).not.toHaveBeenCalled();
    field.remove();
  });

  it("takes over from the field that opened the terminal", () => {
    const field = document.body.appendChild(document.createElement("input"));
    field.focus();
    const { s, focus } = connect();
    s.set({ isConnecting: false });
    vi.advanceTimersByTime(60);
    expect(focus).toHaveBeenCalled();
    field.remove();
  });
});
