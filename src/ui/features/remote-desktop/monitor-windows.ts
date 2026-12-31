/**
 * The extra windows of an RDP session, each one a monitor of it. The main
 * window keeps the one connection and the whole picture; the others show
 * their part of it and send their input back through it.
 */
import { useSyncExternalStore } from "react";
import type Guacamole from "guacamole-common-js";
import { createListeners } from "@/lib/listeners";
import {
  arrangeMonitors,
  bounds,
  contains,
  crossWindows,
  type MonitorView,
  type Point,
  type Region,
  type SessionMonitor,
  type WindowPlace,
} from "./monitor-layout.ts";

/** Matches MONITORS_ARGUMENT in the engine's rdp/monitors.ts. */
export const MONITORS_ARGUMENT = "termix-monitors";
/** The desktop app only opens windows with this name, see main-window.cjs. */
const WINDOW_NAME = "termix-monitor";
const LOOK_MS = 400;
/** Frames go on being drawn this long after something changed. */
const DRAW_MS = 300;

/** One of the person's screens, as the Window Management API lists them. */
interface ScreenDetailed {
  left: number;
  top: number;
  width: number;
  height: number;
  availLeft: number;
  availTop: number;
  availWidth: number;
  availHeight: number;
}

interface ScreenDetails extends EventTarget {
  screens: ScreenDetailed[];
}

type ScreenWindow = Window & {
  getScreenDetails?: () => Promise<ScreenDetails>;
};

export interface MonitorWindow {
  id: number;
  window: Window;
  /** The part that shows the picture. Null until it is on the page. */
  area: HTMLElement | null;
}

/** The session the windows belong to, given by its display. */
export interface MonitorSession {
  client: Guacamole.Client;
  /** Monitors the server side allows, this window's included. */
  max: number;
  dpi?: number;
  /** The part of the main window that shows the picture. */
  main: () => HTMLElement | null;
  send: (layout: string) => void;
  /** The main window shows another part of the picture now. */
  onRegion: () => void;
  /** Binds the pointer, keys and paste of a window's picture. */
  bindInput: (element: HTMLElement, id: number) => () => void;
}

/** What the toolbar lists: the open windows, then screens with room for one. */
export interface MonitorChoice {
  key: string;
  number: number;
  width: number;
  height: number;
  /** The open window. */
  id?: number;
  /** A free screen, by its place in the browser's list. */
  screen?: number;
}

export interface MonitorsState {
  windows: MonitorWindow[];
  /** Null while there is no session that can have more monitors. */
  choices: MonitorChoice[] | null;
  /** One more can be added, and no free screen is known. */
  canAdd: boolean;
  /** New windows land on a free screen by themselves. */
  placesWindows: boolean;
}

const NONE: MonitorsState = {
  windows: [],
  choices: null,
  canAdd: false,
  placesWindows: false,
};

/** Most of the window is on that screen. */
const isOn = (screen: ScreenDetailed, on: Window) =>
  contains(
    {
      x: screen.left,
      y: screen.top,
      width: screen.width,
      height: screen.height,
    },
    { x: on.screenX + on.outerWidth / 2, y: on.screenY + on.outerHeight / 2 },
  );

export function createMonitorWindows() {
  const listeners = createListeners();
  let state = NONE;
  let session: MonitorSession | null = null;
  let windows: MonitorWindow[] = [];
  let screens: ScreenDetails | null = null;
  let nextId = 0;
  let timer: ReturnType<typeof setInterval> | null = null;
  let sent: { order: number[]; list: SessionMonitor[] } | null = null;
  let sentText = "[]";
  let lookedText = "[]";
  let changedAt = 0;
  let mainPlace: WindowPlace | null = null;
  // Exact once a pointer event told how far the page is from the window edge.
  const edges = new WeakMap<Window, Point>();

  const isFree = (screen: ScreenDetailed, except?: number) =>
    !isOn(screen, window) &&
    !windows.some((each) => each.id !== except && isOn(screen, each.window));

  const publish = () => {
    const open = windows.map((each, index): MonitorChoice => {
      const part = sent?.list[sent.order.indexOf(each.id) + 1];
      return {
        key: `window-${each.id}`,
        number: index + 2,
        width: part?.width ?? each.window.innerWidth,
        height: part?.height ?? each.window.innerHeight,
        id: each.id,
      };
    });
    const room = !!session && windows.length + 1 < session.max;
    const free = (room ? (screens?.screens ?? []) : []).flatMap(
      (screen, index): MonitorChoice[] =>
        isFree(screen)
          ? [
              {
                key: `screen-${index}`,
                number: index + 1,
                width: screen.width,
                height: screen.height,
                screen: index,
              },
            ]
          : [],
    );
    state = {
      windows,
      choices: session && session.max > 1 ? [...open, ...free] : null,
      canAdd: room && free.length === 0,
      placesWindows: screens !== null,
    };
    listeners.emit();
  };

  const watchScreens = async (ask: boolean) => {
    const get = (window as ScreenWindow).getScreenDetails;
    if (screens || !get) return;
    try {
      if (!ask) {
        const { state: known } = await navigator.permissions.query({
          name: "window-management" as PermissionName,
        });
        if (known !== "granted") return;
      }
      const found = await get.call(window);
      // The session may have closed while the browser was asking.
      if (!session) return;
      screens = found;
      screens.addEventListener("screenschange", publish);
      publish();
    } catch {
      // Not allowed. The windows can still be dragged over.
    }
  };

  /** Where a part of a window is on the screens. */
  const placeOf = (target: Window, element: HTMLElement): WindowPlace => {
    const rect = element.getBoundingClientRect();
    const side = Math.max(0, (target.outerWidth - target.innerWidth) / 2);
    const edge = edges.get(target) ?? {
      x: side,
      y: Math.max(0, target.outerHeight - target.innerHeight - side),
    };
    return {
      place: {
        x: target.screenX + edge.x + rect.left,
        y: target.screenY + edge.y + rect.top,
        width: rect.width,
        height: rect.height,
      },
      pixelRatio: target.devicePixelRatio || 1,
    };
  };

  /** Asks for the monitors as the windows lie now, once they rest. */
  const look = () => {
    const gone = windows.filter(({ window: each }) => each.closed);
    if (gone.length > 0) {
      windows = windows.filter((each) => !gone.includes(each));
      publish();
    }
    if (windows.length === 0 && sentText === "[]" && timer) {
      clearInterval(timer);
      timer = null;
    }
    const element = session?.main();
    if (!session || !element) return;
    // A hidden tab has no size. Its last one stays.
    const here = placeOf(window, element);
    if (here.place.width > 0 && here.place.height > 0) mainPlace = here;
    if (!mainPlace) return;
    const shown = windows
      .filter((each) => each.area && each.area.clientWidth > 0)
      .map((each) => ({
        id: each.id,
        place: placeOf(each.window, each.area!),
      }));
    const list = arrangeMonitors(
      [mainPlace, ...shown.map((each) => each.place)],
      session.dpi,
    );
    if (!list) return;
    const text = shown.length > 0 ? JSON.stringify(list) : "[]";
    const rests = text === lookedText;
    lookedText = text;
    if (!rests || text === sentText) return;
    sentText = text;
    sent =
      shown.length > 0 ? { order: shown.map((each) => each.id), list } : null;
    session.send(text);
    publish();
    session.onRegion();
  };

  /** Each window's part, once the session is as large as they are together. */
  const partOf = (id: number | "main"): Region | null => {
    if (!sent || !session) return null;
    const all = bounds(sent.list);
    const display = session.client.getDisplay();
    if (
      display.getWidth() !== all.width ||
      display.getHeight() !== all.height
    ) {
      return null;
    }
    const index = id === "main" ? 0 : sent.order.indexOf(id) + 1;
    if (id !== "main" && index === 0) return null;
    const { x, y, width, height } = sent.list[index];
    return { x: x - all.x, y: y - all.y, width, height };
  };

  const viewOf = (id: number | "main"): MonitorView | null => {
    const region = partOf(id);
    const target =
      id === "main" ? window : windows.find((each) => each.id === id)?.window;
    const element =
      id === "main"
        ? session?.main()
        : windows.find((each) => each.id === id)?.area;
    if (!region || !target || !element) return null;
    const { place } = placeOf(target, element);
    const scale = Math.min(
      place.width / region.width,
      place.height / region.height,
    );
    if (!(scale > 0)) return null;
    return {
      region,
      scale,
      origin: {
        x: place.x + (place.width - region.width * scale) / 2,
        y: place.y + (place.height - region.height * scale) / 2,
      },
    };
  };

  const close = (id: number) => {
    const target = windows.find((each) => each.id === id);
    if (!target) return;
    target.window.close();
    windows = windows.filter((each) => each !== target);
    publish();
  };

  const closeAll = () => {
    for (const { window: each } of windows) each.close();
    windows = [];
    publish();
  };

  const placeOn = (target: Window, screen: ScreenDetailed) => {
    target.moveTo(screen.availLeft, screen.availTop);
    target.resizeTo(screen.availWidth, screen.availHeight);
  };

  return {
    subscribe: listeners.subscribe,
    getState: () => state,

    /** The session is up and can have more monitors. */
    attach(next: MonitorSession) {
      session = next;
      sent = null;
      sentText = "[]";
      lookedText = "[]";
      void watchScreens(false);
      publish();
      if (windows.length > 0) look();
    },
    /** The connection is gone. The windows wait for the next one. */
    detach(client: Guacamole.Client) {
      if (session?.client !== client) return;
      session = null;
      sent = null;
      publish();
    },

    /**
     * Opens one more monitor, on a screen from the list or on the next free
     * one. Call it right in the click. False when the browser blocked it.
     */
    add(choice?: MonitorChoice): boolean {
      if (!session || windows.length + 1 >= session.max) return false;
      const screen =
        choice?.screen !== undefined
          ? screens?.screens[choice.screen]
          : undefined;
      const at = screen
        ? `left=${screen.availLeft},top=${screen.availTop},width=${screen.availWidth},height=${screen.availHeight}`
        : `left=${window.screenX + 64},top=${window.screenY + 64},width=1280,height=800`;
      nextId += 1;
      const id = nextId;
      const child = window.open(
        "about:blank",
        `${WINDOW_NAME}-${Date.now()}-${id}`,
        `popup,${at}`,
      );
      if (!child) return false;
      windows = [...windows, { id, window: child, area: null }];
      timer ??= setInterval(look, LOOK_MS);
      publish();
      void (async () => {
        await watchScreens(true);
        const free =
          screen ?? screens?.screens.find((each) => isFree(each, id));
        if (free && !child.closed) placeOn(child, free);
      })();
      return true;
    },
    close,
    closeAll,

    /** The window's picture is on its page. */
    show(id: number, area: HTMLElement | null) {
      windows = windows.map((each) =>
        each.id === id ? { ...each, area } : each,
      );
      state = { ...state, windows };
    },
    bindInput: (element: HTMLElement, id: number) =>
      session?.bindInput(element, id) ?? null,
    session: () => session?.client ?? null,

    /** The part a window shows, null while the session has no monitors. */
    region: partOf,
    /**
     * A point on the picture for one in a window, also when a drag left that
     * window for another.
     */
    locate(id: number | "main", point: Point): Point {
      const from = viewOf(id);
      if (!from) return point;
      const others = (["main", ...windows.map((each) => each.id)] as const)
        .filter((other) => other !== id)
        .map(viewOf)
        .filter((view) => view !== null);
      return crossWindows(from, others, point);
    },
    noteEdge(event: MouseEvent) {
      const target = event.view;
      if (!target) return;
      edges.set(target, {
        x: event.screenX - event.clientX - target.screenX,
        y: event.screenY - event.clientY - target.screenY,
      });
    },

    changed() {
      changedAt = performance.now();
    },
    /** Whether the picture may differ from what a window last drew. */
    isDrawing: () => performance.now() - changedAt < DRAW_MS,
    dispose() {
      closeAll();
      if (timer) clearInterval(timer);
      timer = null;
      session = null;
      screens?.removeEventListener("screenschange", publish);
    },
  };
}

export type MonitorWindows = ReturnType<typeof createMonitorWindows>;

const never = () => () => {};
const none = () => NONE;

export function useMonitorWindows(monitors?: MonitorWindows): MonitorsState {
  return useSyncExternalStore(
    monitors?.subscribe ?? never,
    monitors?.getState ?? none,
  );
}
