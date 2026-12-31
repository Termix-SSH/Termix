import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  terminal: null as null | Record<string, never>,
  url: { url: "ws://termix/terminal" } as { url: string } | null,
  wsUrl: vi.fn(),
  resized: null as null | (() => void),
}));
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    options: Record<string, unknown>;
    csi: [object, () => boolean][] = [];
    osc = new Map<number, (data: string) => boolean>();
    typed: ((data: string) => void) | null = null;
    element: HTMLElement | null = null;
    write = vi.fn();
    focus = vi.fn();
    dispose = vi.fn();
    resize = vi.fn();
    parser = {
      registerCsiHandler: (id: object, handler: () => boolean) =>
        this.csi.push([id, handler]),
      registerDcsHandler: vi.fn(),
      registerOscHandler: (id: number, handler: (data: string) => boolean) =>
        this.osc.set(id, handler),
    };
    constructor(options: Record<string, unknown>) {
      this.options = { ...options };
      m.terminal = this as never;
    }
    open(element: HTMLElement) {
      const screen = document.createElement("div");
      screen.className = "xterm-screen";
      Object.defineProperty(screen, "offsetWidth", { value: 1000 });
      Object.defineProperty(screen, "offsetHeight", { value: 500 });
      Object.defineProperty(element, "clientWidth", { value: 500 });
      Object.defineProperty(element, "clientHeight", { value: 500 });
      element.append(screen);
    }
    onData(handler: (data: string) => void) {
      this.typed = handler;
    }
  },
}));
vi.mock("@/features/ssh-terminal/terminal/terminal-renderers", () => ({
  loadRendererAddons: () => ({ dispose: vi.fn() }),
}));
vi.mock("@/api/plugin-transport", () => ({
  pluginWsUrl: (...args: unknown[]) => {
    m.wsUrl(...args);
    return Promise.resolve(m.url);
  },
}));
vi.mock("@/look/use-theme", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTheme: () => ({ mode: "dark" }),
}));

import { SharedTerminal } from "@/features/ssh-terminal/terminal/SharedTerminal";

class Socket {
  static OPEN = 1;
  static last: Socket | null = null;
  readyState = 1;
  sent: unknown[] = [];
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(readonly url: string) {
    Socket.last = this;
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close = vi.fn(() => this.onclose?.());
  say(message: unknown) {
    act(() =>
      this.onmessage?.({
        data: typeof message === "string" ? message : JSON.stringify(message),
      }),
    );
  }
}

const calls = { onReady: vi.fn(), onClosed: vi.fn(), onRecording: vi.fn() };
const terminal = () =>
  m.terminal as unknown as {
    options: Record<string, number | boolean>;
    csi: [object, () => boolean][];
    osc: Map<number, (data: string) => boolean>;
    typed: ((data: string) => void) | null;
    write: ReturnType<typeof vi.fn>;
    resize: ReturnType<typeof vi.fn>;
    focus: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
  };
async function open(control = false) {
  const view = render(
    <SharedTerminal
      token="a/b"
      control={control}
      origin="local"
      isVisible
      {...calls}
    />,
  );
  await act(async () => {});
  return view;
}

beforeEach(() => {
  vi.stubGlobal("WebSocket", Socket);
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => run());
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(run: () => void) {
        m.resized = run;
      }
      observe() {}
      disconnect() {}
    },
  );
  Socket.last = null;
  m.url = { url: "ws://termix/terminal" };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("someone else's terminal", () => {
  it("joins with the one time token and draws what comes in", async () => {
    await open();
    expect(m.wsUrl).toHaveBeenCalledWith("ssh-terminal", "/terminal", {
      origin: "local",
      login: false,
    });
    const socket = Socket.last!;
    expect(socket.url).toBe("ws://termix/terminal?shareToken=a%2Fb");
    socket.say({ type: "connected" });
    socket.say({ type: "data", data: "hello" });
    socket.say({ type: "data", data: 5 });
    socket.say("not json");
    socket.say({ type: "recording", active: true, required: false });
    expect(calls.onReady).toHaveBeenCalledOnce();
    expect(terminal().write.mock.calls).toEqual([["hello"]]);
    expect(calls.onRecording).toHaveBeenCalledWith(
      expect.objectContaining({ active: true }),
    );
  });

  it("keeps the owner's size and shrinks the text to fit", async () => {
    await open();
    const size = terminal().options.fontSize as number;
    Socket.last!.say({ type: "resized", cols: 200, rows: 50 });
    Socket.last!.say({ type: "resized", cols: 0, rows: 50 });
    expect(terminal().resize.mock.calls).toEqual([[200, 50]]);
    expect(terminal().options.fontSize).toBe(size / 2);
    for (let i = 0; i < 5; i++) act(() => m.resized!());
    expect(terminal().options.fontSize).toBe(4);
  });

  it("sends nothing typed when it may only watch", async () => {
    await open();
    expect(terminal().options.disableStdin).toBe(true);
    expect(terminal().typed).toBeNull();
    expect(terminal().focus).not.toHaveBeenCalled();
  });

  it("has no command box to send from", async () => {
    const view = await open();
    expect(view.container.querySelector("textarea")).toBeNull();
    expect(view.container.querySelector("[data-command-box]")).toBeNull();
  });

  it("types with control, but never answers for the terminal", async () => {
    await open(true);
    terminal().typed!("ls\r");
    expect(Socket.last!.sent).toEqual([{ type: "input", data: "ls\r" }]);
    Socket.last!.readyState = 3;
    terminal().typed!("x");
    expect(Socket.last!.sent).toHaveLength(1);
    // The owner's terminal answers these.
    expect(terminal().csi.every(([, handler]) => handler())).toBe(true);
    expect(terminal().osc.get(11)!("?")).toBe(true);
    expect(terminal().osc.get(11)!("#fff")).toBe(false);
  });

  it("keeps the connection up", async () => {
    vi.useFakeTimers();
    await open();
    vi.advanceTimersByTime(30_000);
    expect(Socket.last!.sent).toEqual([{ type: "ping" }]);
  });

  it("says once when it is over", async () => {
    await open();
    Socket.last!.say({ type: "sessionTerminatedByOwner" });
    act(() => Socket.last!.onclose?.());
    expect(calls.onClosed).toHaveBeenCalledOnce();
    expect(Socket.last!.close).toHaveBeenCalled();
  });

  it("is over when there is no way to connect", async () => {
    m.url = null;
    await open();
    expect(Socket.last).toBeNull();
    expect(calls.onClosed).toHaveBeenCalledOnce();
  });

  it("leaves quietly when the page goes away", async () => {
    const view = await open();
    view.unmount();
    expect(Socket.last!.close).toHaveBeenCalled();
    expect(terminal().dispose).toHaveBeenCalled();
    expect(calls.onClosed).not.toHaveBeenCalled();
  });
});
