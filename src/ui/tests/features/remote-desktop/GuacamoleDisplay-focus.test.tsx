import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";

// The Touchscreen emulator releases a tap from a 250 ms timer. If that delayed
// release refocused the display, it would steal focus from the soft-keyboard
// textarea opened meanwhile and dismiss the phone keyboard.
const mocks = vi.hoisted(() => {
  const state = {
    client: null as null | {
      sendSize: ReturnType<typeof vi.fn>;
      sendMouseState: ReturnType<typeof vi.fn>;
      connect: ReturnType<typeof vi.fn>;
      element: HTMLDivElement;
      onstatechange: ((state: number) => void) | null;
      onerror: ((error: { message?: string }) => void) | null;
      createArgumentValueStream: ReturnType<typeof vi.fn>;
      onclipboard?: unknown;
    },
    resizeCallback: null as null | (() => void),
    keyboardReset: vi.fn(),
    tunnel: null as null | {
      oninstruction: null | ((opcode: string, args: string[]) => void);
      onstatechange?: ((state: number) => void) | null;
    },
  };
  return state;
});

vi.mock("guacamole-common-js", async (importOriginal) => {
  const { default: original } =
    await importOriginal<typeof import("guacamole-common-js")>();
  class Client {
    sendSize = vi.fn();
    sendMouseState = vi.fn();
    sendKeyEvent = vi.fn();
    createClipboardStream = vi.fn(() => ({
      sendBlob: vi.fn(),
      sendEnd: vi.fn(),
    }));
    createArgumentValueStream = vi.fn(() => ({
      sendBlob: vi.fn(),
      sendEnd: vi.fn(),
    }));
    disconnect = vi.fn();
    onstatechange: ((state: number) => void) | null = null;
    onerror: ((error: { message?: string }) => void) | null = null;
    element = document.createElement("div");
    constructor() {
      mocks.client = this;
    }
    getDisplay() {
      return {
        getElement: () => this.element,
        getWidth: () => 1280,
        getHeight: () => 720,
        scale: vi.fn(),
        onresize: null,
      };
    }
    connect = vi.fn();
  }
  class Keyboard {
    pressed: Record<number, boolean> = {};
    onkeydown: unknown = null;
    onkeyup: unknown = null;
    reset() {
      mocks.keyboardReset();
    }
  }
  const Status = { Code: { SUCCESS: 0 } };
  return {
    default: {
      Client,
      Keyboard,
      ArrayBufferWriter: original.ArrayBufferWriter,
      Mouse: original.Mouse,
      Status,
      WebSocketTunnel: class {
        oninstruction: null | ((opcode: string, args: string[]) => void) = null;
        constructor() {
          mocks.tunnel = this;
        }
      },
    },
  };
});

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("@/lib/electron", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isElectron: () => false,
}));
vi.mock("@/lib/base-path", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getBasePath: () => "",
}));
vi.mock("@/api/connection-origin", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  resolveConnectionOrigin: async () => "remote",
}));

import {
  GuacamoleDisplay,
  type GuacamoleDisplayHandle,
} from "@/features/remote-desktop/GuacamoleDisplay";
import type { MonitorWindows } from "@/features/remote-desktop/monitor-windows";
import { SharedScreen } from "@/features/remote-desktop/SharedScreen";

class FakeResizeObserver {
  constructor(callback: () => void) {
    mocks.resizeCallback = callback;
  }
  observe() {}
  disconnect() {}
}

beforeEach(() => {
  mocks.client = null;
  mocks.tunnel = null;
  mocks.resizeCallback = null;
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    width: 1024,
    height: 768,
    top: 0,
    left: 0,
    right: 1024,
    bottom: 768,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
});

afterEach(() => {
  // Let the tap release timer run while the DOM still exists.
  if (vi.isFakeTimers()) act(() => vi.runOnlyPendingTimers());
  vi.useRealTimers();
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function renderConnectedDisplay() {
  const ref = createRef<GuacamoleDisplayHandle>();
  render(
    <GuacamoleDisplay
      connectionConfig={{ protocol: "vnc", token: "test-token" }}
      isVisible
      touchMode="touchscreen"
      ref={ref}
    />,
  );
  await vi.waitFor(() => expect(mocks.client).not.toBeNull());
  await vi.waitFor(() => expect(mocks.client!.connect).toHaveBeenCalled());
  const client = mocks.client!;
  act(() => client.onstatechange?.(3)); // CONNECTED
  return { client, ref };
}

function dispatchTouch(
  target: HTMLElement,
  type: "touchstart" | "touchend",
  x: number,
  y: number,
) {
  const point = [{ identifier: 0, clientX: x, clientY: y, target }];
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "touches", {
    value: type === "touchend" ? [] : point,
  });
  Object.defineProperty(event, "changedTouches", { value: point });
  act(() => {
    target.dispatchEvent(event);
  });
}

type FakeTouch = {
  identifier: number;
  clientX: number;
  clientY: number;
  target: EventTarget;
};

function finger(
  identifier: number,
  target: EventTarget,
  x: number,
  y: number,
): FakeTouch {
  return { identifier, clientX: x, clientY: y, target };
}

function dispatchTouches(
  target: HTMLElement,
  type: "touchstart" | "touchmove" | "touchend",
  touches: FakeTouch[],
  changed: FakeTouch[],
) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "touches", { value: touches });
  Object.defineProperty(event, "changedTouches", { value: changed });
  act(() => {
    target.dispatchEvent(event);
  });
}

function tap(display: HTMLElement) {
  const point = finger(9, display, 100, 100);
  dispatchTouches(display, "touchstart", [point], [point]);
  dispatchTouches(display, "touchend", [], [point]);
}

describe("GuacamoleDisplay two-finger gesture ownership", () => {
  it("ignores a finger resting outside the display", async () => {
    const { client } = await renderConnectedDisplay();
    const display = client.element;
    const toolbar = document.createElement("div");
    document.body.appendChild(toolbar);
    try {
      const a = finger(0, toolbar, 10, 10);
      const b = finger(1, display, 200, 200);
      const bMoved = finger(1, display, 240, 240);
      dispatchTouches(display, "touchstart", [a, b], [b]);
      dispatchTouches(display, "touchmove", [a, bMoved], [bMoved]);
      dispatchTouches(display, "touchend", [a], [bMoved]);
      dispatchTouches(toolbar, "touchend", [], [a]);

      vi.useFakeTimers();
      client.sendMouseState.mockClear();
      tap(display);

      expect(client.sendMouseState).toHaveBeenCalledWith(
        expect.objectContaining({ left: true }),
      );
    } finally {
      toolbar.remove();
    }
  });

  it("still clicks after a normal two-finger gesture on the display", async () => {
    const { client } = await renderConnectedDisplay();
    const display = client.element;
    const a = finger(0, display, 100, 100);
    const b = finger(1, display, 200, 200);
    const aMoved = finger(0, display, 140, 140);
    const bMoved = finger(1, display, 240, 240);
    dispatchTouches(display, "touchstart", [a], [a]);
    dispatchTouches(display, "touchstart", [a, b], [b]);
    dispatchTouches(display, "touchmove", [aMoved, bMoved], [aMoved, bMoved]);
    dispatchTouches(display, "touchend", [aMoved], [bMoved]);
    dispatchTouches(display, "touchend", [], [aMoved]);

    vi.useFakeTimers();
    client.sendMouseState.mockClear();
    tap(display);

    expect(client.sendMouseState).toHaveBeenCalledWith(
      expect.objectContaining({ left: true }),
    );
  });
});

describe("GuacamoleDisplay focus", () => {
  it("keeps the soft keyboard focused through a tap's delayed release", async () => {
    const { client, ref } = await renderConnectedDisplay();
    const display = client.element;
    // The paste catcher is a textarea too; pick the soft keyboard by label.
    const textarea = document.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="remoteDesktop.toolbar.showKeyboard"]',
    )!;
    expect(textarea).not.toBeNull();
    vi.useFakeTimers();

    dispatchTouch(display, "touchstart", 100, 100);
    dispatchTouch(display, "touchend", 100, 100);

    expect(document.activeElement).toBe(display);
    expect(client.sendMouseState).toHaveBeenCalledWith(
      expect.objectContaining({ left: true }),
    );

    act(() => {
      vi.advanceTimersByTime(100);
    });
    act(() => {
      ref.current!.openSoftKeyboard();
    });
    expect(document.activeElement).toBe(textarea);

    client.sendMouseState.mockClear();
    act(() => {
      vi.advanceTimersByTime(300);
    });

    expect(client.sendMouseState).toHaveBeenCalledWith(
      expect.objectContaining({ left: false }),
    );
    expect(document.activeElement).toBe(textarea);
  });

  it("focuses the display on a real mousedown", async () => {
    const { client } = await renderConnectedDisplay();
    const display = client.element;
    expect(document.activeElement).not.toBe(display);

    act(() => {
      display.dispatchEvent(
        new MouseEvent("mousedown", { bubbles: true, cancelable: true }),
      );
    });

    expect(document.activeElement).toBe(display);
  });

  it("focuses the display on a forwarded physical mouse move", async () => {
    const { client } = await renderConnectedDisplay();
    const display = client.element;
    expect(document.activeElement).not.toBe(display);

    act(() => {
      display.dispatchEvent(
        new MouseEvent("mousemove", {
          bubbles: true,
          clientX: 200,
          clientY: 150,
        }),
      );
    });

    expect(client.sendMouseState).toHaveBeenCalled();
    expect(document.activeElement).toBe(display);
  });
});

describe("the recording instruction", () => {
  it("is read by the page and never reaches the client", async () => {
    const onRecording = vi.fn();
    render(
      <GuacamoleDisplay
        connectionConfig={{ protocol: "vnc", token: "test-token" }}
        isVisible
        onRecording={onRecording}
      />,
    );
    await act(async () => {
      await vi.waitFor(() => expect(mocks.tunnel?.oninstruction).toBeTruthy());
    });
    const say = (...args: string[]) =>
      act(() => mocks.tunnel!.oninstruction!("termix-recording", args));
    say("1", "1", "");
    say("0", "0", "diskFull");
    expect(onRecording.mock.calls).toEqual([
      [{ active: true, required: true }],
      [{ active: false, required: false, cutShort: "diskFull" }],
    ]);
  });
});

describe("what the session can do", () => {
  const clipboard = {
    pictureOut: true,
    filesOut: true,
    pictureIn: true,
    filesIn: true,
  };
  async function join(viewer: boolean) {
    const calls = { onCopiedFiles: vi.fn() };
    const attach = vi.fn();
    const monitors = {
      attach,
      detach: vi.fn(),
      region: () => null,
    } as unknown as MonitorWindows;
    render(
      <GuacamoleDisplay
        connectionConfig={{ protocol: "rdp", token: "test-token" }}
        isVisible
        viewer={viewer ? "watch" : undefined}
        monitors={monitors}
        {...calls}
      />,
    );
    await vi.waitFor(() => expect(mocks.client?.connect).toHaveBeenCalled());
    act(() =>
      mocks.tunnel!.oninstruction!("termix-session", [
        JSON.stringify({ monitors: 4, clipboard }),
      ]),
    );
    const files = [{ path: "a", size: 1, modified: 0, directory: false }];
    act(() =>
      mocks.tunnel!.oninstruction!("termix-clipboard-files", [
        "1",
        JSON.stringify(files),
        "",
      ]),
    );
    const names = mocks.client!.createArgumentValueStream.mock.calls.map(
      ([, name]) => name,
    );
    return { ...calls, attach, files, names };
  }

  it("reaches the owner, whose page says it knows it", async () => {
    const { attach, files, names, onCopiedFiles } = await join(false);
    expect(names).toEqual(["termix-page"]);
    expect(attach).toHaveBeenCalledWith(expect.objectContaining({ max: 4 }));
    expect(onCopiedFiles).toHaveBeenLastCalledWith({ id: "1", files });
  });

  it("is nothing for a guest", async () => {
    const { attach, names, onCopiedFiles } = await join(true);
    expect(names).toEqual([]);
    expect(attach).not.toHaveBeenCalled();
    expect(onCopiedFiles).not.toHaveBeenCalled();
  });
});

describe("the RD Gateway instruction", () => {
  it("hands the question to the page and drops one it can not read", async () => {
    const onGatewayQuestion = vi.fn();
    render(
      <GuacamoleDisplay
        connectionConfig={{ protocol: "rdp", token: "test-token" }}
        isVisible
        onGatewayQuestion={onGatewayQuestion}
      />,
    );
    await act(async () => {
      await vi.waitFor(() => expect(mocks.tunnel?.oninstruction).toBeTruthy());
    });
    const question = { kind: "consent", gateway: "g", text: "t", digest: "d" };
    act(() => {
      for (const arg of ["{", JSON.stringify(question)])
        mocks.tunnel!.oninstruction!("termix-gateway-question", [arg]);
    });
    expect(onGatewayQuestion.mock.calls).toEqual([[question]]);
  });
});

describe("someone else's session", () => {
  const press = (element: HTMLElement) =>
    act(() => {
      for (const type of ["mousemove", "mousedown", "mouseup"])
        element.dispatchEvent(
          new MouseEvent(type, { bubbles: true, clientX: 200, clientY: 150 }),
        );
    });
  async function join(control: boolean) {
    const calls = { onReady: vi.fn(), onClosed: vi.fn(), onRecording: vi.fn() };
    render(
      <SharedScreen
        token="one-time"
        protocol="rdp"
        control={control}
        origin="local"
        isVisible
        {...calls}
      />,
    );
    await vi.waitFor(() => expect(mocks.client?.connect).toHaveBeenCalled());
    const client = mocks.client!;
    act(() => client.onstatechange?.(3));
    act(() => mocks.resizeCallback?.());
    return { client, ...calls };
  }

  it("sends nothing at all when it may only watch", async () => {
    const { client } = await join(false);
    press(client.element);
    expect(client.sendMouseState).not.toHaveBeenCalled();
    expect(client.sendSize).not.toHaveBeenCalled();
  });

  it("clicks with control, and never touches the size or clipboard", async () => {
    const { client } = await join(true);
    press(client.element);
    expect(client.sendMouseState).toHaveBeenCalled();
    expect(client.sendSize).not.toHaveBeenCalled();
    expect(client.onclipboard).toBeFalsy();
  });
});

describe("GuacamoleDisplay after a lost session", () => {
  const start = async () => {
    const onError = vi.fn();
    const onLost = vi.fn();
    render(
      <GuacamoleDisplay
        connectionConfig={{ protocol: "vnc", token: "test-token" }}
        isVisible
        onError={onError}
        onLost={onLost}
      />,
    );
    await vi.waitFor(() => expect(mocks.client?.connect).toHaveBeenCalled());
    return { client: mocks.client!, onError, onLost };
  };

  it("keeps the old connection's error off the next one", async () => {
    const { client, onError, onLost } = await start();
    act(() => client.onstatechange?.(3));
    act(() => mocks.tunnel!.onstatechange?.(2)); // CLOSED
    act(() => client.onstatechange?.(5));
    act(() => client.onerror?.({ message: "aborted" }));
    expect(onLost).toHaveBeenCalledOnce();
    expect(onError).not.toHaveBeenCalled();
  });

  it("still says why a connection never came up", async () => {
    const { client, onError } = await start();
    act(() => client.onerror?.({ message: "refused" }));
    expect(onError).toHaveBeenCalledExactlyOnceWith("refused");
  });
});

describe("closing the display", () => {
  it("lets go of held keys, which stops their repeat timers", async () => {
    await renderConnectedDisplay();
    mocks.keyboardReset.mockClear();
    cleanup();
    expect(mocks.keyboardReset).toHaveBeenCalled();
  });
});

describe("GuacamoleDisplay with a microphone", () => {
  it("passes on what the engine says, only for its own session", async () => {
    const microphone = {
      attach: vi.fn(),
      detach: vi.fn(),
      wanted: vi.fn(),
      setViewOnly: vi.fn(),
    };
    const { unmount } = render(
      <GuacamoleDisplay
        connectionConfig={{ protocol: "rdp", token: "test-token" }}
        isVisible
        microphone={microphone as never}
      />,
    );
    await vi.waitFor(() => expect(mocks.client?.connect).toHaveBeenCalled());
    const client = mocks.client;
    const say = mocks.tunnel!.oninstruction!;
    expect(microphone.attach).toHaveBeenCalledExactlyOnceWith(client);
    act(() => say("termix-microphone", ["44100", "2"]));
    expect(microphone.wanted).toHaveBeenCalledExactlyOnceWith(["44100", "2"]);
    act(() => say("termix-view-only", ["1"]));
    expect(microphone.setViewOnly).toHaveBeenCalledExactlyOnceWith(true);
    unmount();
    expect(microphone.detach).toHaveBeenCalledWith(client);
    say("termix-microphone", ["44100", "2"]);
    expect(microphone.wanted).toHaveBeenCalledOnce();
  });
});
