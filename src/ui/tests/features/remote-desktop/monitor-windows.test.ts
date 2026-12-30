import type Guacamole from "guacamole-common-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMonitorWindows,
  type MonitorSession,
  type MonitorWindows,
} from "@/features/remote-desktop/monitor-windows";

interface FakeWindow {
  closed: boolean;
  screenX: number;
  screenY: number;
  outerWidth: number;
  outerHeight: number;
  innerWidth: number;
  innerHeight: number;
  devicePixelRatio: number;
  close(): void;
  moveTo(x: number, y: number): void;
  resizeTo(width: number, height: number): void;
}

function fakeWindow(): FakeWindow {
  return {
    closed: false,
    screenX: 1100,
    screenY: 0,
    outerWidth: 1000,
    outerHeight: 800,
    innerWidth: 1000,
    innerHeight: 800,
    devicePixelRatio: 1,
    close() {
      this.closed = true;
    },
    moveTo(x, y) {
      this.screenX = x;
      this.screenY = y;
    },
    resizeTo(width, height) {
      this.outerWidth = this.innerWidth = width;
      this.outerHeight = this.innerHeight = height;
    },
  };
}

const area = (width: number, height: number) => {
  const element = document.createElement("div");
  element.getBoundingClientRect = () => new DOMRect(0, 0, width, height);
  Object.defineProperty(element, "clientWidth", { value: width });
  return element;
};

let monitors: MonitorWindows;
let opened: FakeWindow[];
let picture: { width: number; height: number };
let session: MonitorSession & {
  send: ReturnType<typeof vi.fn<(layout: string) => void>>;
};

beforeEach(() => {
  vi.useFakeTimers();
  opened = [];
  vi.spyOn(window, "open").mockImplementation(() => {
    const made = fakeWindow();
    opened.push(made);
    return made as unknown as Window;
  });
  for (const [name, value] of Object.entries({
    screenX: 0,
    screenY: 0,
    outerWidth: 1000,
    outerHeight: 800,
    innerWidth: 1000,
    innerHeight: 800,
  })) {
    vi.stubGlobal(name, value);
  }
  picture = { width: 1000, height: 800 };
  const main = area(1000, 800);
  session = {
    client: {
      getDisplay: () => ({
        getWidth: () => picture.width,
        getHeight: () => picture.height,
      }),
    } as unknown as Guacamole.Client,
    max: 3,
    main: () => main,
    send: vi.fn(),
    onRegion: vi.fn(),
    bindInput: vi.fn(() => () => {}),
  };
  monitors = createMonitorWindows();
});

afterEach(() => {
  monitors.dispose();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Opens a window and puts its picture on its page. */
function addShown() {
  expect(monitors.add()).toBe(true);
  const { id } = monitors.getState().windows.at(-1)!;
  monitors.show(id, area(1000, 800));
  return id;
}
const rest = () => vi.advanceTimersByTime(1000);
const lastLayout = () =>
  JSON.parse(session.send.mock.lastCall![0]) as { x: number }[];

describe("extra monitor windows", () => {
  it("are not offered before a session can have them", () => {
    expect(monitors.getState().choices).toBeNull();
    expect(monitors.add()).toBe(false);
    monitors.attach({ ...session, max: 1 });
    expect(monitors.getState()).toMatchObject({ choices: null, canAdd: false });
    monitors.attach(session);
    expect(monitors.getState()).toMatchObject({ choices: [], canAdd: true });
  });

  it("ask for the layout once they rest, and only when it changed", () => {
    monitors.attach(session);
    addShown();
    vi.advanceTimersByTime(400);
    expect(session.send).not.toHaveBeenCalled();
    rest();
    expect(session.send).toHaveBeenCalledOnce();
    expect(lastLayout()).toMatchObject([
      { x: 0, y: 0, width: 1000, height: 800, primary: true },
      { x: 1000, y: 0, width: 1000, height: 800, primary: false },
    ]);
    rest();
    expect(session.send).toHaveBeenCalledOnce();
    opened[0].moveTo(-1100, 0);
    rest();
    expect(lastLayout()[1].x).toBe(-1000);
  });

  it("show their part once the session is that large", () => {
    monitors.attach(session);
    const id = addShown();
    rest();
    expect(monitors.region("main")).toBeNull();
    expect(monitors.locate(id, { x: 7, y: 7 })).toEqual({ x: 7, y: 7 });
    picture.width = 2000;
    expect(monitors.region("main")).toEqual({
      x: 0,
      y: 0,
      width: 1000,
      height: 800,
    });
    expect(monitors.region(id)).toMatchObject({ x: 1000, y: 0 });
    // Past the main window's right edge, 100 pixels into the other one.
    expect(monitors.locate("main", { x: 1200, y: 10 })).toEqual({
      x: 1100,
      y: 10,
    });
  });

  it("take their monitor away when the person closes one", () => {
    monitors.attach(session);
    addShown();
    rest();
    opened[0].close();
    rest();
    expect(session.send).toHaveBeenLastCalledWith("[]");
    expect(monitors.getState().windows).toEqual([]);
    expect(monitors.region("main")).toBeNull();
  });

  it("stop at what the session allows, and at a blocked window", () => {
    monitors.attach(session);
    addShown();
    addShown();
    expect(monitors.getState().canAdd).toBe(false);
    expect(monitors.add()).toBe(false);
    monitors.close(monitors.getState().windows[0].id);
    expect(opened[0].closed).toBe(true);
    vi.mocked(window.open).mockReturnValue(null);
    expect(monitors.add()).toBe(false);
  });

  it("stay over a reconnect and close with the session's tab", () => {
    monitors.attach(session);
    const id = addShown();
    rest();
    monitors.detach({} as Guacamole.Client);
    expect(monitors.session()).toBe(session.client);
    monitors.detach(session.client);
    expect(monitors.getState().choices).toBeNull();
    expect(monitors.region(id)).toBeNull();
    expect(monitors.bindInput(document.body, id)).toBeNull();
    const next = {
      ...session,
      client: { ...session.client } as Guacamole.Client,
      send: vi.fn(),
    };
    monitors.attach(next);
    rest();
    expect(next.send).toHaveBeenCalledOnce();
    monitors.dispose();
    expect(opened[0].closed).toBe(true);
  });

  it("land on a free screen where the browser knows the screens", async () => {
    const screen = (left: number) => ({
      left,
      top: 0,
      width: 1000,
      height: 800,
      availLeft: left,
      availTop: 20,
      availWidth: 1000,
      availHeight: 780,
    });
    const details = Object.assign(new EventTarget(), {
      screens: [screen(0), screen(5000)],
    });
    vi.stubGlobal("getScreenDetails", async () => details);
    vi.stubGlobal("navigator", {
      permissions: { query: async () => ({ state: "granted" }) },
    });
    monitors.attach(session);
    await vi.advanceTimersByTimeAsync(0);
    const { choices, canAdd } = monitors.getState();
    expect(canAdd).toBe(false);
    expect(choices).toMatchObject([{ number: 2, screen: 1 }]);
    expect(monitors.add(choices![0])).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(opened[0]).toMatchObject({ screenX: 5000, screenY: 20 });
    expect(monitors.getState().placesWindows).toBe(true);
  });

  it("do not watch the screens once the session is closed", async () => {
    const details = Object.assign(new EventTarget(), { screens: [] });
    const listen = vi.spyOn(details, "addEventListener");
    let answer = (_: typeof details) => {};
    vi.stubGlobal(
      "getScreenDetails",
      () => new Promise<typeof details>((resolve) => (answer = resolve)),
    );
    vi.stubGlobal("navigator", {
      permissions: { query: async () => ({ state: "granted" }) },
    });
    monitors.attach(session);
    await vi.advanceTimersByTimeAsync(0);
    monitors.dispose();
    answer(details);
    await vi.advanceTimersByTimeAsync(0);
    expect(listen).not.toHaveBeenCalled();
  });
});

it("frames are drawn for a moment after a change", () => {
  monitors.changed();
  expect(monitors.isDrawing()).toBe(true);
  vi.advanceTimersByTime(400);
  expect(monitors.isDrawing()).toBe(false);
});
