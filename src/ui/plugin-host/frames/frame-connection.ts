/**
 * The shell's end of every plugin frame.
 *
 * Frames all have the origin "null", so a message is matched to its frame by
 * the window that sent it, never by origin. A frame that says hello gets a
 * port; every call it makes is checked in frame-calls before anything happens.
 */

import type {
  FrameEvents,
  FrameConnection,
} from "@/plugin-host/frames/frame-connection-types";
import { receiveFrameDiag } from "@/diagnostics/frame-diag";
import { PLUGIN_SETTINGS_CHANGED_EVENT } from "@/api/plugins-api";
import {
  isFrameMessage,
  type FrameRole,
  type WireComponent,
} from "@/plugin-frame/protocol";
import { FramePort } from "@/plugin-frame/rpc";
import { handleForFrame } from "./frame-grants";
import { handleCall, releaseFrame, resetFrameCalls } from "./frame-calls";
import { decodeHostIconValue } from "./host-icons";
import { frameChangeFor, onSharedStateChange } from "./frame-state";
import { dataRowsFor, onDataRowsChange } from "./data-rows";
import { writeFrameStorage } from "./frame-storage";
import {
  disposeForeignView,
  placeForeignViews,
  setForeignProps,
} from "./foreign-views";

const connections = new Set<FrameConnection>();
let listening = false;

function onMessage(event: MessageEvent) {
  if (!isFrameMessage(event.data)) return;
  for (const connection of connections) {
    if (event.source !== connection.iframe.contentWindow) continue;
    if (event.data.t === "hello") {
      // A frame that reloaded says hello again and gets a new port.
      if (
        event.data.role !== connection.role ||
        (connection.role === "view" && event.data.key !== connection.key)
      ) {
        return;
      }
      connection.port?.close();
      // What the old page held is gone with it.
      releaseFrame(connection.owner);
      connection.port = createPort(connection, event.source as Window);
      return;
    }
    connection.port?.receive(event.data);
    return;
  }
}

function listen() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener("message", onMessage);
}

let connectionCount = 0;

/** Starts talking to a frame element once its page says hello. */
export function connectFrame(
  iframe: HTMLIFrameElement,
  pluginId: string,
  role: FrameRole,
  key: string | undefined,
  events: FrameEvents,
): FrameConnection {
  listen();
  const stopShared = onSharedStateChange((changed) => {
    connection.port?.emit("state", frameChangeFor(pluginId, changed));
  });
  // Data hooks run only in the background frame.
  const stopRows =
    role === "background"
      ? onDataRowsChange((changedId) => {
          if (changedId !== pluginId) return;
          connection.port?.emit("state", { dataRows: dataRowsFor(pluginId) });
        })
      : () => {};
  const connection: FrameConnection = {
    pluginId,
    role,
    key,
    owner: `${pluginId}:${++connectionCount}`,
    iframe,
    port: null,
    events,
    lastInteraction: 0,
    close: () => {
      connections.delete(connection);
      releaseFrame(connection.owner);
      stopShared();
      stopRows();
      connection.port?.close();
      connection.port = null;
    },
  };
  connections.add(connection);
  return connection;
}

/** Sends one event to every open frame of a plugin, or of every plugin. */
export function broadcastToFrames(
  name: string,
  data: unknown,
  pluginId?: string,
): void {
  for (const connection of connections) {
    if (pluginId && connection.pluginId !== pluginId) continue;
    connection.port?.emit(name, data);
  }
}

function createPort(connection: FrameConnection, target: Window): FramePort {
  return new FramePort({
    post: (message) => target.postMessage(message, "*"),
    onCall: (method, args) => {
      connection.events.onCall?.();
      return handleCall(connection, method, args);
    },
    onEvent: (name, data) => handleEvent(connection, name, data),
    rawEvent: (name, data) => connection.events.onRaw?.(name, data) === true,
    fnPrefix: "s",
    icon: (ref) => decodeHostIconValue(ref),
    component: (ref: WireComponent) => ref,
    replace: (value) => handleForFrame(value, connection.pluginId),
  });
}

type FrameEventHandler = (connection: FrameConnection, data: unknown) => void;

/** What the shell does with a frame's events; the rest go to its owner. */
const FRAME_EVENTS: Record<string, FrameEventHandler> = {
  storage: ({ pluginId }, data) => {
    const entry = data as { key?: unknown; value?: unknown } | null;
    if (typeof entry?.key !== "string") return;
    writeFrameStorage(
      pluginId,
      entry.key,
      typeof entry.value === "string" ? entry.value : null,
    );
  },
  pointer: (connection, data) => {
    noteUse(connection);
    connection.events.onEvent?.("pointer", data);
  },
  focus: (connection, data) => {
    noteUse(connection);
    connection.events.onEvent?.("focus", data);
  },
  key: (connection, data) => {
    noteUse(connection);
    forwardKey(connection.iframe, data);
  },
  focusRequest: ({ role, iframe, port }) => {
    if (role !== "view" || !frameMayTakeFocus(iframe)) return;
    if (document.activeElement !== iframe) {
      iframe.focus({ preventScroll: true });
    }
    port?.emit("focusGranted");
  },
  ready: ({ events }) => events.onReady?.(),
  failed: ({ events }, data) => events.onFailed?.(String(data ?? "failed")),
  diag: ({ pluginId }, data) => receiveFrameDiag(pluginId, data),
  "foreign.place": ({ owner }, data) => placeForeignViews(owner, data),
  "foreign.props": ({ owner }, data) => {
    const entry = (data ?? {}) as { id?: unknown; props?: unknown };
    setForeignProps(owner, entry.id, entry.props);
  },
  "foreign.dispose": ({ owner }, data) =>
    disposeForeignView(owner, (data as { id?: unknown } | null)?.id),
  settingsChanged: ({ pluginId }, data) => {
    const { scope, hostId } = (data ?? {}) as {
      scope?: unknown;
      hostId?: unknown;
    };
    if (!["admin", "user", "host"].includes(String(scope))) return;
    window.dispatchEvent(
      new CustomEvent(PLUGIN_SETTINGS_CHANGED_EVENT, {
        detail: {
          pluginId,
          scope,
          hostId: typeof hostId === "number" ? hostId : undefined,
        },
      }),
    );
  },
};

function handleEvent(connection: FrameConnection, name: string, data: unknown) {
  if (Object.hasOwn(FRAME_EVENTS, name)) FRAME_EVENTS[name](connection, data);
  else connection.events.onEvent?.(name, data);
}

/**
 * A frame says itself when it was clicked, so one nobody can click (a hidden
 * tab, the background frame) is not believed.
 */
function noteUse(connection: FrameConnection): void {
  const { iframe } = connection;
  if (!iframe.isConnected) return;
  if (iframe.checkVisibility?.({ visibilityProperty: true }) === false) return;
  if (iframe.style.pointerEvents === "none") return;
  connection.lastInteraction = Date.now();
}

/**
 * A view's code may move focus into its frame, as page plugins could, while
 * the frame is on screen and the user is not busy elsewhere in the shell: a
 * field, a dialog or a menu keeps its focus.
 */
function frameMayTakeFocus(iframe: HTMLIFrameElement): boolean {
  if (!iframe.isConnected || iframe.closest("[inert]")) return false;
  // A hidden tab's frame is display:none (no boxes) or visibility:hidden,
  // which it inherits.
  if (iframe.getClientRects().length === 0) return false;
  if (getComputedStyle(iframe).visibility === "hidden") return false;
  const active = document.activeElement as HTMLElement | null;
  if (!active || active === document.body || active === iframe) return true;
  // Never from another frame the user can see, such as a terminal they are
  // typing in: a plugin could keep pulling focus to read the keys.
  if (active instanceof HTMLIFrameElement) {
    return (
      active.getClientRects().length === 0 ||
      getComputedStyle(active).visibility === "hidden"
    );
  }
  if (
    active.isContentEditable ||
    active instanceof HTMLInputElement ||
    active instanceof HTMLTextAreaElement ||
    active instanceof HTMLSelectElement
  ) {
    return false;
  }
  return !active.closest(
    '[role="dialog"], [role="alertdialog"], [role="menu"]',
  );
}

/** Replays a key the frame left alone on the shell, for its shortcuts. */
function forwardKey(iframe: HTMLIFrameElement, data: unknown) {
  const key = data as Record<string, unknown> | null;
  if (!key || typeof key.key !== "string") return;
  const event = new KeyboardEvent("keydown", {
    key: key.key,
    code: typeof key.code === "string" ? key.code : "",
    ctrlKey: key.ctrlKey === true,
    metaKey: key.metaKey === true,
    altKey: key.altKey === true,
    shiftKey: key.shiftKey === true,
    bubbles: true,
    cancelable: true,
  });
  // From the frame itself, where the key was pressed: a field or dialog the
  // person is in elsewhere never gets a key from a plugin.
  iframe.dispatchEvent(event);
}

/** Test seam. */
export function resetFrameConnections(): void {
  for (const connection of [...connections]) connection.close();
  resetFrameCalls();
}
