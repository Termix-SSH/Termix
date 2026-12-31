import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MonitorWindowViews } from "@/features/remote-desktop/MonitorWindows";
import type {
  MonitorsState,
  MonitorWindows,
} from "@/features/remote-desktop/monitor-windows";

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({
    t: (key: string, params?: { number: number }) =>
      params ? `${key} ${params.number}` : key,
  }),
}));

let frame: HTMLIFrameElement;
let target: Window;
let draw: () => void;
const context = { drawImage: vi.fn() };

/** The other window is a frame here, which has a document of its own too. */
beforeEach(() => {
  frame = document.createElement("iframe");
  document.body.append(frame);
  target = frame.contentWindow!;
  target.requestAnimationFrame = (next) => {
    draw = () => next(0);
    return 1;
  };
  target.cancelAnimationFrame = vi.fn();
  Object.assign(target, {
    CSSStyleSheet: class {
      replaceSync = vi.fn();
    },
  });
  for (const each of [document, target.document]) {
    Object.defineProperty(each, "adoptedStyleSheets", {
      configurable: true,
      writable: true,
      value: [],
    });
  }
  const { HTMLCanvasElement: Canvas } = target as Window & typeof globalThis;
  vi.spyOn(Canvas.prototype, "getContext").mockReturnValue(context as never);
  context.drawImage.mockClear();
});
afterEach(() => {
  cleanup();
  frame.remove();
  document.head.innerHTML = "";
  document.documentElement.removeAttribute("data-theme");
  vi.restoreAllMocks();
});

const picture = document.createElement("canvas");
const cursor = { width: 16, height: 16, getCanvas: () => picture };

function monitors(patch: Partial<MonitorsState> = {}) {
  const state: MonitorsState = {
    windows: [{ id: 4, window: target, area: null }],
    choices: [],
    canAdd: false,
    placesWindows: false,
    ...patch,
  };
  const unbind = vi.fn();
  const fake = {
    subscribe: () => () => {},
    getState: () => state,
    show: vi.fn(),
    bindInput: vi.fn(() => unbind),
    closeAll: vi.fn(),
    isDrawing: vi.fn(() => false),
    region: vi.fn(
      () =>
        null as null | { x: number; y: number; width: number; height: number },
    ),
    session: () => ({
      getDisplay: () => ({
        cursorX: 1100,
        cursorY: 40,
        cursorHotspotX: 2,
        cursorHotspotY: 3,
        getCursorLayer: () => cursor,
        getDefaultLayer: () => ({ getCanvas: () => picture }),
      }),
    }),
  };
  return { fake, unbind, view: fake as unknown as MonitorWindows };
}

describe("a monitor's window", () => {
  it("looks like the main one, also after the theme changed", async () => {
    document.documentElement.setAttribute("data-theme", "dark");
    document.head.innerHTML = '<link rel="stylesheet" href="/app.css">';
    const sheet = { cssRules: [{ cssText: "a { color: red; }" }] };
    document.adoptedStyleSheets = [sheet as unknown as CSSStyleSheet];
    render(<MonitorWindowViews monitors={monitors().view} />);
    const other = target.document;
    expect(other.title).toBe("remoteDesktop.toolbar.monitor 2 | Termix");
    expect(other.documentElement.dataset.theme).toBe("dark");
    expect(other.head.querySelector("link")!.getAttribute("href")).toBe(
      new URL("/app.css", document.baseURI).href,
    );
    const [own] = other.adoptedStyleSheets;
    expect(own.replaceSync).toHaveBeenCalledWith("a { color: red; }");

    document.documentElement.setAttribute("data-theme", "light");
    await vi.waitFor(() =>
      expect(other.documentElement.dataset.theme).toBe("light"),
    );
  });

  it("draws its part of the picture with the pointer", () => {
    const { fake, view } = monitors();
    render(<MonitorWindowViews monitors={view} />);
    const canvas = target.document.querySelector("canvas")!;
    const area = canvas.parentElement!;
    Object.defineProperty(area, "clientWidth", { value: 400 });
    Object.defineProperty(area, "clientHeight", { value: 400 });
    act(() => draw());
    expect(canvas.style.visibility).toBe("hidden");
    expect(area.textContent).toContain("remoteDesktop.monitors.waiting");

    fake.region.mockReturnValue({ x: 1000, y: 0, width: 800, height: 600 });
    act(() => draw());
    expect(canvas.style.visibility).toBe("visible");
    expect([canvas.width, canvas.height]).toEqual([800, 600]);
    expect(canvas.style.width).toBe("400px");
    expect(context.drawImage.mock.calls).toEqual([
      [picture, 1000, 0, 800, 600, 0, 0, 800, 600],
      [picture, 0, 0, 16, 16, 98, 37, 16, 16],
    ]);
    // Nothing changed, so nothing is drawn.
    act(() => draw());
    expect(context.drawImage).toHaveBeenCalledTimes(2);
    fake.isDrawing.mockReturnValue(true);
    act(() => draw());
    expect(context.drawImage).toHaveBeenCalledTimes(4);
  });

  it("takes input only while there is a session", () => {
    const lost = monitors({ choices: null });
    const { rerender } = render(<MonitorWindowViews monitors={lost.view} />);
    expect(target.document.body.textContent).toContain(
      "remoteDesktop.monitors.noSession",
    );
    expect(lost.fake.bindInput).not.toHaveBeenCalled();
    const { fake, unbind, view } = monitors();
    rerender(<MonitorWindowViews monitors={view} />);
    expect(fake.bindInput).toHaveBeenCalledWith(
      target.document.querySelector("canvas"),
      4,
    );
    cleanup();
    expect(unbind).toHaveBeenCalledOnce();
    expect(fake.show).toHaveBeenLastCalledWith(4, null);
  });

  it("closes with the page, and says how to move it", () => {
    const { fake, view } = monitors();
    const { rerender } = render(<MonitorWindowViews monitors={view} />);
    expect(target.document.body.textContent).toContain(
      "remoteDesktop.monitors.hint",
    );
    window.dispatchEvent(new Event("pagehide"));
    expect(fake.closeAll).toHaveBeenCalledOnce();
    rerender(
      <MonitorWindowViews monitors={monitors({ placesWindows: true }).view} />,
    );
    expect(target.document.body.textContent).not.toContain(
      "remoteDesktop.monitors.hint",
    );
  });
});
