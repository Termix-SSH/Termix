/**
 * Runs a framed plugin's frontend.
 *
 * Its activate runs in a hidden background frame, which reports each
 * registration as data. Here every registration is replayed into the same
 * app object an in-page plugin gets (so ids, keys, permissions and host
 * scoping work the same), with components swapped for frame views,
 * functions for calls into the frame, and hooks for values the frame sends.
 *
 * What a plugin registered is cached per user and asset version. With a
 * cache hit the registrations are replayed at boot and the background frame
 * starts only when something needs live code: a hook value, an answer not
 * cached yet, an action, a view of the plugin, or a settings change. A frame
 * that holds no live value stops again after a few idle minutes. Plugins
 * whose frame keeps working on its own (timers, sockets, shell
 * subscriptions started in activate) always run.
 */

import { useEffect, useMemo, type ComponentType } from "react";
import type { PluginSummary } from "@/api/plugins-api";
import type { PluginManifest } from "@/app-api";
import {
  isWireComponent,
  isWireFn,
  type WireComponent,
} from "@/plugin-frame/protocol";
import { decode } from "@/plugin-frame/wire";
import { decodeHostIconValue } from "./host-icons";
import { answerAsked, answerDone } from "./answer-pending";
import { getUserInfo } from "@/main-axios";
import { isElectron } from "@/lib/electron";
import { loadMyPermissions } from "@/hooks/use-permissions";
import { createPluginApp, type PluginAppHandle } from "../app";
import {
  connectFrame,
  frameUrl,
  mayCallHandle,
  type FrameConnection,
} from "./frame-connection";
import { SANDBOX, type FrameFit } from "./PluginFrameView";
import { FRAME_ALLOW } from "./frame-allow";
import { FramedView, SlotFramedView } from "./framed-view";
import {
  clearFrameValues,
  getFrameValue,
  setFrameValue,
  useFrameValue,
} from "./frame-values";
import { toPluginHostRecord } from "../bridge";
import { addDataRow } from "./data-rows";
import { setFrameMeta } from "./frame-meta";
import { setFrameDemand } from "./frame-demand";
import {
  isPlainValue,
  readCachedPlugin,
  trimAnswers,
  writeCachedPlugin,
} from "./registration-cache";
import { trackColdBoot } from "./cold-boot";
import { frameBlockedReason } from "./frames-blocked";
import { setTabHandleOwner } from "./tab-handle-owners";
import { isGuestRuntime } from "../guest-runtime";

import { extensionFit } from "./slot-fit";
import { hasUserActivation } from "./user-activation";
type UseNeed = () => void;

/** A host value the frame sent, as a hook. */
function hostTableValue(pluginId: string, key: string, useNeed: UseNeed) {
  return (host: { id: string | number }) => {
    useNeed();
    const table = useFrameValue(pluginId, key) as
      Record<string, unknown> | undefined;
    return (table?.[String(host.id)] as never) ?? null;
  };
}

/**
 * A data slot row, as a hook: tells the frame the row is on screen (so its
 * hook runs for it) and reads the value the frame sent back.
 */
function rowTableValue(pluginId: string, key: string, useNeed: UseNeed) {
  return (context: Record<string, unknown>, rowKey: string) => {
    useNeed();
    let json = "";
    try {
      json = JSON.stringify(context);
    } catch {
      json = "";
    }
    useEffect(
      () => addDataRow(pluginId, key, rowKey, json ? JSON.parse(json) : {}),
      [rowKey, json],
    );
    const table = useFrameValue(pluginId, key) as
      Record<string, unknown> | undefined;
    return (table?.[rowKey] as never) ?? null;
  };
}

const START_TIMEOUT_MS = 20_000;
const MEMO_LIMIT = 500;
/** How long a failed answer counts as the fallback before it is asked again. */
const ANSWER_RETRY_MS = 5_000;
/** Longest wait between asks for an answer that keeps failing. */
const ANSWER_RETRY_MAX_MS = 60_000;

/** The wait after a key failed `count` times in a row: doubles up to a minute. */
function retryDelay(count: number): number {
  return Math.min(
    ANSWER_RETRY_MS * 2 ** Math.max(count - 1, 0),
    ANSWER_RETRY_MAX_MS,
  );
}
/**
 * A background frame with no live work, nothing on screen needing it and no
 * calls of its own stops after this long unused. Its answers stay cached.
 */
export const FRAME_IDLE_MS = 15_000;
const IDLE_CHECK_MS = 5_000;
/** A frame that called the shell this recently is still working. */
export const FRAME_BUSY_MS = 3_000;
/** Idle background frames kept at once; the least recently used stop first. */
const MAX_IDLE_FRAMES = 4;
/** Registrations a fresh frame did not report again by then are dropped. */
const STALE_GRACE_MS = 1_500;
/**
 * A frame that just started often sends empty values before its own data
 * loads. Values already on screen stay this long, then the newest is shown.
 */
export const VALUE_GRACE_MS = 1_500;
/**
 * Redraws per registration per second. A caller that builds new arguments
 * every render (a fresh host object) would otherwise redraw forever.
 */
const REFRESH_LIMIT = 20;

interface FramedPlugin {
  handle: PluginAppHandle;
  dispose: () => void;
  /**
   * Settles once a frame started at boot reported. The app does not wait
   * for it; a rejection means the plugin could not start.
   */
  ready: Promise<void>;
}

type AsyncFn = (...args: unknown[]) => Promise<unknown>;

interface Registration {
  rid: string;
  kind: string;
  /** As the frame sent it, functions still references. */
  raw: unknown;
  data: Record<string, unknown>;
  dispose: () => void;
  memos: Map<string, (...args: unknown[]) => unknown>;
  /** A redraw is queued on the shared timer. */
  refreshQueued: boolean;
  refreshes: number[];
}

/**
 * Redraws from every frame share one timer, so answers that land together
 * re-register in one task and React draws the host rows once, not once per
 * plugin. While answers keep coming, like when a long host list scrolls,
 * the timer waits for a pause, up to REDRAW_MAX_WAIT_MS.
 */
const REDRAW_PAUSE_MS = 30;
const REDRAW_MAX_WAIT_MS = 250;
const queuedRedraws: Array<() => void> = [];
let redrawTimer: ReturnType<typeof setTimeout> | null = null;
let redrawFirstQueued = 0;
function flushRedraws(): void {
  redrawTimer = null;
  for (const next of queuedRedraws.splice(0)) next();
}
function queueRedraw(run: () => void): void {
  queuedRedraws.push(run);
  const now = Date.now();
  if (redrawTimer) clearTimeout(redrawTimer);
  else redrawFirstQueued = now;
  const left = REDRAW_MAX_WAIT_MS - (now - redrawFirstQueued);
  redrawTimer = setTimeout(
    flushRedraws,
    Math.max(0, Math.min(REDRAW_PAUSE_MS, left)),
  );
}

interface LiveFrame {
  iframe: HTMLIFrameElement;
  connection: FrameConnection | null;
  ready: boolean;
  /** Registrations this frame reported, in wire form. */
  raw: Map<string, unknown>;
}

function container(): HTMLElement {
  let node = document.getElementById("termix-plugin-frames");
  if (!node) {
    node = document.createElement("div");
    node.id = "termix-plugin-frames";
    document.body.appendChild(node);
  }
  return node;
}

const HIDDEN_STYLE =
  "position:fixed;left:0;top:0;width:0;height:0;border:0;opacity:0;pointer-events:none;";
const OVERLAY_STYLE =
  "position:fixed;inset:0;width:100vw;height:100vh;border:0;opacity:1;pointer-events:auto;z-index:60;background:transparent;color-scheme:normal;";

/**
 * A background frame covers the whole shell while it shows a dialog, so it
 * may only start doing that right after the user asked the plugin for
 * something: one of these registrations, run with a real click or key.
 */
const ASKING_KINDS = new Set([
  "action",
  "hostAction",
  "hostContextMenuItem",
  "hostEditorToolbarItem",
  "paletteEntry",
  "keybindingAction",
  "slotContribution",
  "railItem",
]);
const OVERLAY_ASK_MS = 10_000;

/**
 * Host fields that change all the time and would make every answer new, which
 * boots every plugin's frame again. Answers are not redone when these change.
 */
const LIVE_HOST_FIELDS = new Set([
  "cpu",
  "ram",
  "lastAccess",
  "status",
  "online",
  "childHosts",
  "sortOrder",
]);

/**
 * An answer key with each host cut down to its id, so a host whose fields
 * changed finds its last answer. Null when the key holds no host.
 */
function hostSlot(key: string): string | null {
  try {
    const args = JSON.parse(key) as unknown;
    if (!Array.isArray(args)) return null;
    let found = false;
    const slot = args.map((arg) => {
      if (arg && typeof arg === "object" && "id" in arg && "ip" in arg) {
        found = true;
        return { host: String((arg as { id: unknown }).id) };
      }
      return arg;
    });
    return found ? JSON.stringify(slot) : null;
  } catch {
    return null;
  }
}

function stableKey(args: unknown[]): string {
  try {
    return JSON.stringify(args, function (this: unknown, key, value) {
      if (typeof value === "function") return undefined;
      const holder = this as Record<string, unknown>;
      if (LIVE_HOST_FIELDS.has(key) && "id" in holder && "ip" in holder) {
        return undefined;
      }
      return value;
    });
  } catch {
    return String(Math.random());
  }
}

/** Same registration, apart from the function reference ids. */
function sameShape(a: unknown, b: unknown): boolean {
  try {
    const shape = (value: unknown) =>
      JSON.stringify(value, (_key, item) =>
        isWireFn(item) ? "\u0000fn" : item,
      );
    return shape(a) === shape(b);
  } catch {
    return false;
  }
}

/** Swaps each function reference for its path, so it survives a new frame. */
function markFunctions(value: unknown, path: string[] = []): unknown {
  if (value === null || typeof value !== "object") return value;
  if (isWireFn(value)) return { $fn: JSON.stringify(path) };
  if (Array.isArray(value)) {
    return value.map((item, index) =>
      markFunctions(item, [...path, String(index)]),
    );
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] = markFunctions(item, [...path, key]);
  }
  return out;
}

function atPath(value: unknown, path: string[]): unknown {
  let current = value;
  for (const key of path) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

function hashText(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

let userKeyPromise: Promise<string | null> | null = null;

/**
 * Who the cache belongs to: the user and a hash of their grants, so a
 * grant change made anywhere starts from fresh answers.
 */
function currentUserKey(): Promise<string | null> {
  // A guest page has no user, and asking would send it to sign in.
  if (isGuestRuntime()) return Promise.resolve(null);
  userKeyPromise ??= Promise.all([getUserInfo(), loadMyPermissions()])
    .then(([user, grants]) => {
      if (!user?.userId) return null;
      const text = JSON.stringify([
        grants.isAdmin,
        [...grants.permissions].sort(),
      ]);
      return `${user.userId}:${hashText(text)}`;
    })
    .catch(() => null);
  return userKeyPromise;
}

if (typeof window !== "undefined") {
  const forget = () => {
    userKeyPromise = null;
  };
  window.addEventListener("termix:logout", forget);
  window.addEventListener("permissionsChanged", forget);
}

const views = new Map<string, ComponentType<Record<string, unknown>>>();

/**
 * One component per plugin, key and fit, so re-registering never remounts.
 * A fit of `{ slot }` follows what that slot's owner declares.
 */
function framed(
  pluginId: string,
  ref: unknown,
  fit: FrameFit | { slot: string },
  adapt?: (props: Record<string, unknown>) => Record<string, unknown>,
  variant = "",
): ComponentType<Record<string, unknown>> | undefined {
  if (!isWireComponent(ref)) return undefined;
  const key = (ref as WireComponent).$component;
  const fitKey = typeof fit === "string" ? fit : `slot:${fit.slot}`;
  const id = `${pluginId}\u0000${key}\u0000${fitKey}\u0000${variant}`;
  let view = views.get(id);
  if (!view) {
    view =
      typeof fit === "string"
        ? function Framed(props: Record<string, unknown>) {
            const sent = useFrameHandle(pluginId, props);
            return (
              <FramedView
                pluginId={pluginId}
                frameKey={key}
                how={fit}
                // A rail panel lies on the sidebar; a dashboard card lets the
                // layout's card color show.
                transparent={variant === "panel" || variant === "card"}
                onSidebar={variant === "panel"}
                adapt={adapt}
                props={sent}
              />
            );
          }
        : function Framed(props: Record<string, unknown>) {
            const sent = useFrameHandle(pluginId, props);
            return (
              <SlotFramedView
                pluginId={pluginId}
                frameKey={key}
                slotId={fit.slot}
                adapt={adapt}
                props={sent}
              />
            );
          };
    view.displayName = `Framed(${pluginId}:${key})`;
    setFrameMeta(view, { pluginId, frameKey: key, adapt });
    views.set(id, view);
  }
  return view;
}

function assignHandle(ref: unknown, value: unknown): void {
  if (typeof ref === "function") (ref as (value: unknown) => void)(value);
  else if (ref && typeof ref === "object" && "current" in ref) {
    (ref as { current: unknown }).current = value;
  }
}

/**
 * A ref can't reach a frame, so a view that hands back a handle (a session
 * tab) gets __setHandle instead. What it sends is the frame's handle, with
 * async methods, and goes away with the view.
 */
export function useFrameHandle(
  pluginId: string,
  props: Record<string, unknown>,
): Record<string, unknown> {
  const handleRef = props.handleRef;
  const setHandle = useMemo(
    () =>
      handleRef
        ? (value: unknown) => {
            const handle = value && typeof value === "object" ? value : null;
            if (handle) setTabHandleOwner(handle, pluginId);
            assignHandle(handleRef, handle);
          }
        : undefined,
    [handleRef, pluginId],
  );
  useEffect(
    () => () => {
      if (handleRef) assignHandle(handleRef, null);
    },
    [handleRef],
  );
  return useMemo(() => {
    if (!setHandle) return props;
    const { handleRef: _ref, ...rest } = props;
    void _ref;
    return { ...rest, __setHandle: setHandle };
  }, [props, setHandle]);
}

/** Things a frame can't be handed: refs, DOM nodes, React children. */
function plainProps(props: Record<string, unknown>): Record<string, unknown> {
  const { handleRef, children, ...rest } = props;
  void handleRef;
  void children;
  // A standalone view's query can't be cloned; the frame rebuilds it.
  if (rest.params instanceof URLSearchParams) {
    const { params, ...others } = rest;
    return { ...others, __params: params.toString() };
  }
  return rest;
}

function companionProps(pluginId: string) {
  return (props: Record<string, unknown>) => {
    const { getHandle, ...rest } = plainProps(props);
    return {
      ...rest,
      // The frame turns this back into getHandle(), with async methods.
      handleCall: (method: unknown, ...args: unknown[]) => {
        if (!mayCallHandle(pluginId, method)) {
          throw new Error("Not allowed on this tab");
        }
        const handle = (getHandle as (() => unknown) | undefined)?.() as
          Record<string, unknown> | null | undefined;
        const fn = handle?.[method as string];
        return typeof fn === "function"
          ? (fn as (...a: unknown[]) => unknown).apply(handle, args)
          : undefined;
      },
    };
  };
}

/** A host editor section sends a patch function; it runs on the latest form. */
function hostSectionProps(props: Record<string, unknown>) {
  const rest = plainProps(props);
  const form = rest.form as Record<string, unknown> | undefined;
  const updateForm = rest.updateForm as
    | ((
        patch: (form: Record<string, unknown>) => Record<string, unknown>,
      ) => void)
    | undefined;
  return {
    ...rest,
    updateForm: async (patch: unknown) => {
      if (typeof patch !== "function" || !updateForm || !form) return;
      const next = (await (patch as AsyncFn)(form)) as Record<string, unknown>;
      if (!next || typeof next !== "object") return;
      const changed: Record<string, unknown> = {};
      for (const [name, value] of Object.entries(next)) {
        if (form[name] !== value) changed[name] = value;
      }
      updateForm((latest) => ({ ...latest, ...changed }));
    },
  };
}

function manifestFor(summary: PluginSummary): PluginManifest {
  return {
    id: summary.id,
    name: summary.name,
    version: summary.version,
    description: "",
    author: { name: "" },
    license: "",
    category: "",
    engine: { termix: "", api: "2" },
    capabilities: summary.capabilities ?? [],
    dependencies: summary.dependencies,
    optionalDependencies: summary.optionalDependencies,
    contributes: summary.contributes as PluginManifest["contributes"],
    icon: summary.icon,
  };
}

/** Background frames that may boot at once; the rest wait their turn. */
export const MAX_STARTING_FRAMES = 3;
/** A frame booted only to learn what its plugin registers stops this soon. */
export const COLD_LINGER_MS = 1_000;
/** Longest a cold frame keeps its slot while it still answers calls. */
const COLD_ANSWER_MS = 5_000;

interface SlotTicket {
  urgent: boolean;
  go: () => void;
}

let startingFrames = 0;
const slotQueue: SlotTicket[] = [];

interface RunningFrame {
  lastUse: () => number;
  /** Up, with nothing that needs it running. */
  idle: () => boolean;
  stop: () => void;
}
const runningFrames = new Map<string, RunningFrame>();

/** Stops the least recently used idle frames past MAX_IDLE_FRAMES. */
function trimIdleFrames(): void {
  const idle = [...runningFrames.values()]
    .filter((entry) => entry.idle())
    .sort((a, b) => a.lastUse() - b.lastUse());
  for (const entry of idle.slice(
    0,
    Math.max(0, idle.length - MAX_IDLE_FRAMES),
  )) {
    entry.stop();
  }
}

function nextSlot(): void {
  for (;;) {
    // Frames something on screen needs get a lane of their own on top.
    const index = slotQueue.findIndex((ticket) => ticket.urgent);
    const urgent = index >= 0;
    const limit = urgent ? MAX_STARTING_FRAMES * 2 : MAX_STARTING_FRAMES;
    if (slotQueue.length === 0 || startingFrames >= limit) return;
    const [ticket] = slotQueue.splice(urgent ? index : 0, 1);
    startingFrames++;
    ticket.go();
  }
}

/**
 * Waits for a boot slot. Frames something on screen needs go before frames
 * that only report registrations. Call the result once the frame is up.
 */
function takeFrameSlot(ticket: Omit<SlotTicket, "go">): {
  ready: Promise<() => void>;
  promote: () => void;
} {
  let entry: SlotTicket | null = null;
  const ready = new Promise<() => void>((resolve) => {
    entry = {
      ...ticket,
      go: () => {
        let released = false;
        resolve(() => {
          if (released) return;
          released = true;
          startingFrames--;
          nextSlot();
        });
      },
    };
    slotQueue.push(entry);
    nextSlot();
  });
  return {
    ready,
    promote: () => {
      if (entry) entry.urgent = true;
    },
  };
}

/** Test seam. */
export function resetFrameSlots(): void {
  startingFrames = 0;
  slotQueue.length = 0;
  runningFrames.clear();
}

/**
 * Starts a framed plugin. Resolves once its registrations are in place:
 * from the cache right away, else once the background frame finished
 * activate.
 */
export async function startFramedPlugin(
  summary: PluginSummary,
): Promise<FramedPlugin> {
  const pluginId = summary.id;
  const assetVersion = summary.assetVersion ?? "";
  // Refresh desktop registrations recorded before the first handshake
  // reliably reported Electron availability.
  const version = isElectron() ? `desktop-v2:${assetVersion}` : assetVersion;
  const handle = createPluginApp(
    pluginId,
    manifestFor(summary),
    summary.contributes,
  );
  const app = handle.app as unknown as Record<
    string,
    (...args: unknown[]) => () => void
  >;
  const registrations = new Map<string, Registration>();

  let frame: LiveFrame | null = null;
  let starting: Promise<void> | null = null;
  let disposed = false;
  let userKey: string | null = null;
  /** Work the frame does by itself; any entry keeps it running. */
  let live: string[] = [];
  let needs = 0;
  let pending = 0;
  let overlay = false;
  /** When the user last asked this plugin for something. */
  let askedAt = 0;
  let lastUse = Date.now();
  /** When the frame last called the shell (an API call, a toast, ...). */
  let lastFrameCall = 0;
  let idleTimer: ReturnType<typeof setInterval> | null = null;
  const answers: Record<string, unknown> = {};
  const values: Record<string, unknown> = {};

  // The shell's own tab and host objects never cross: a plain tab record
  // and the host as this plugin may see it.
  const plainHost = (host: unknown) =>
    host && typeof host === "object" && "id" in host
      ? toPluginHostRecord(
          host as Parameters<typeof toPluginHostRecord>[0],
          pluginId,
        )
      : host;
  const plainTab = (tab: unknown) => {
    if (!tab || typeof tab !== "object") return tab;
    const record = tab as Record<string, unknown>;
    return {
      id: record.id,
      instanceId: record.instanceId,
      type: record.type,
      label: record.label,
      hostId: (record.host as { id?: unknown } | undefined)?.id,
    };
  };
  const tabAndHost = (args: unknown[]) => [
    plainTab(args[0]),
    plainHost(args[1]),
  ];
  // Every tab has a new id, so answers are kept per tab type and host.
  const tabKey = (args: unknown[]) => {
    const tab = args[0] as Record<string, unknown> | null | undefined;
    return [
      tab && typeof tab === "object"
        ? {
            type: tab.type,
            embedded: String(tab.id ?? "").startsWith("embed-"),
          }
        : tab,
      ...args.slice(1),
    ];
  };
  const hostFirst = (args: unknown[]) => [plainHost(args[0]), ...args.slice(1)];
  // A slot owner's context may carry a host with every plugin's settings.
  const scopedContext = (context: unknown) => {
    if (!context || typeof context !== "object") return context;
    const record = context as Record<string, unknown>;
    return "host" in record
      ? { ...record, host: plainHost(record.host) }
      : record;
  };

  let persistTimer: ReturnType<typeof setTimeout> | null = null;
  const persist = () => {
    if (!userKey || disposed || persistTimer) return;
    persistTimer = setTimeout(() => {
      persistTimer = null;
      writeNow();
    }, 500);
  };
  const writeNow = () => {
    if (!userKey || disposed) return;
    writeCachedPlugin(userKey, pluginId, {
      version,
      live,
      registrations: [...registrations.values()].map((record) => ({
        rid: record.rid,
        kind: record.kind,
        raw: record.raw,
      })),
      answers: trimAnswers(answers),
      values: { ...values },
    });
  };

  const isLive = () => live.length > 0;
  const isIdle = () =>
    !!frame?.ready &&
    !isLive() &&
    needs === 0 &&
    pending === 0 &&
    !overlay &&
    Date.now() - lastFrameCall >= FRAME_BUSY_MS;

  const teardown = (current: LiveFrame) => {
    current.connection?.close();
    current.iframe.remove();
  };

  const stopFrame = () => {
    releaseHeld();
    const current = frame;
    if (!current) return;
    if (runningFrames.get(pluginId)?.stop === stopIdle) {
      runningFrames.delete(pluginId);
    }
    frame = null;
    overlay = false;
    teardown(current);
    if (idleTimer) clearInterval(idleTimer);
    idleTimer = null;
  };

  /** Stops the frame with its answers saved, so the next ask is instant. */
  const stopIdle = () => {
    if (!isIdle()) return;
    if (import.meta.env.DEV) console.debug(`[frame] stop ${pluginId}: idle`);
    writeNow();
    stopFrame();
  };

  const checkIdle = () => {
    if (!userKey || !isIdle()) return;
    if (Date.now() - lastUse < FRAME_IDLE_MS) return;
    stopIdle();
  };

  let promoteSlot: (() => void) | null = null;
  /** Ends a boot still under way, which frees its slot. */
  let abortBoot: ((error?: Error) => void) | null = null;

  /** A cold boot's slot, kept until it stops so few cold frames live at once. */
  let heldSlot: (() => void) | null = null;
  const releaseHeld = () => {
    const release = heldSlot;
    heldSlot = null;
    release?.();
  };

  /** Starts the background frame if it is not running. */
  const ensureFrame = (
    reason: string,
    urgent = true,
    hold = false,
  ): Promise<void> => {
    if (disposed) return Promise.reject(new Error("Plugin stopped"));
    if (frame?.ready) return Promise.resolve();
    if (starting) {
      if (urgent) promoteSlot?.();
      return starting;
    }
    if (import.meta.env.DEV)
      console.debug(`[frame] boot ${pluginId}: ${reason}`);
    const slot = takeFrameSlot({ urgent });
    promoteSlot = slot.promote;
    starting = slot.ready.then((release) => {
      promoteSlot = null;
      if (disposed) {
        release();
        starting = null;
        throw new Error("Plugin stopped");
      }
      return bootFrame().then(
        () => {
          if (hold) heldSlot = release;
          else release();
        },
        (error: unknown) => {
          release();
          throw error;
        },
      );
    });
    return starting;
  };

  const bootFrame = (): Promise<void> =>
    new Promise<void>((resolve, reject) => {
      const iframe = document.createElement("iframe");
      iframe.setAttribute("sandbox", SANDBOX);
      iframe.setAttribute("referrerpolicy", "no-referrer");
      if (FRAME_ALLOW) iframe.setAttribute("allow", FRAME_ALLOW);
      iframe.setAttribute("title", pluginId);
      iframe.setAttribute("aria-hidden", "true");
      iframe.dataset.pluginFrame = pluginId;
      iframe.dataset.frameRole = "background";
      iframe.setAttribute("style", HIDDEN_STYLE);
      const current: LiveFrame = {
        iframe,
        connection: null,
        ready: false,
        raw: new Map(),
      };
      let settled = false;
      let holdUntil = Number.POSITIVE_INFINITY;
      const heldValues = new Map<string, unknown>();
      const applyValue = (key: string, value: unknown) => {
        heldValues.delete(key);
        setFrameValue(pluginId, key, value);
        if (isPlainValue(value)) {
          values[key] = value;
        } else {
          delete values[key];
        }
        persist();
      };
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        abortBoot = null;
        clearTimeout(timer);
        starting = null;
        if (error) {
          heldValues.clear();
          teardown(current);
          if (frame === current) frame = null;
          reject(error);
          return;
        }
        current.ready = true;
        holdUntil = Date.now() + VALUE_GRACE_MS;
        // Still applied after the frame stopped, unless a newer one runs.
        setTimeout(() => {
          if (disposed || (frame && frame !== current)) {
            return heldValues.clear();
          }
          for (const [key, value] of [...heldValues]) applyValue(key, value);
        }, VALUE_GRACE_MS);
        lastUse = Date.now();
        resolve();
        if (!idleTimer) idleTimer = setInterval(checkIdle, IDLE_CHECK_MS);
        runningFrames.set(pluginId, {
          lastUse: () => lastUse,
          idle: () => !!userKey && isIdle(),
          stop: stopIdle,
        });
        trimIdleFrames();
        // Cached registrations the new frame no longer makes go away.
        setTimeout(() => {
          if (frame !== current || disposed) return;
          for (const rid of [...registrations.keys()]) {
            if (!current.raw.has(rid)) dropRecord(rid);
          }
          persist();
        }, STALE_GRACE_MS);
      };
      abortBoot = finish;
      current.connection = connectFrame(
        iframe,
        pluginId,
        "background",
        undefined,
        {
          onReady: () => finish(),
          onFailed: (message) => finish(new Error(message)),
          onCall: () => {
            lastFrameCall = Date.now();
          },
          onRaw: (name, data) => {
            if (name !== "register") return false;
            register(data, current);
            return true;
          },
          onEvent: (name, data) => {
            if (name === "unregister") {
              const rid = (data as { rid?: unknown } | null)?.rid;
              if (typeof rid === "string") {
                current.raw.delete(rid);
                dropRecord(rid);
                persist();
              }
            } else if (name === "value") {
              const entry = data as { key?: unknown; value?: unknown } | null;
              if (typeof entry?.key !== "string") return;
              if (
                Date.now() < holdUntil &&
                getFrameValue(pluginId, entry.key) !== undefined
              ) {
                heldValues.set(entry.key, entry.value);
                return;
              }
              applyValue(entry.key, entry.value);
            } else if (name === "overlay") {
              const active =
                (data as { active?: unknown } | null)?.active === true;
              if (active && !overlay && Date.now() - askedAt > OVERLAY_ASK_MS) {
                if (import.meta.env.DEV) {
                  console.warn(
                    `[frame-policy] refused ${pluginId}: an overlay nobody asked for`,
                  );
                }
                return;
              }
              overlay = active;
              iframe.setAttribute(
                "style",
                overlay ? OVERLAY_STYLE : HIDDEN_STYLE,
              );
              if (overlay) iframe.focus();
              lastUse = Date.now();
            } else if (name === "live") {
              const reasons = (data as { reasons?: unknown } | null)?.reasons;
              const next = Array.isArray(reasons)
                ? reasons.filter((r): r is string => typeof r === "string")
                : [];
              live = [...new Set(next)].sort();
              persist();
            }
          },
        },
      );
      frame = current;
      const timer = setTimeout(() => {
        void frameBlockedReason(pluginId).then((reason) =>
          finish(
            new Error(
              reason ??
                `activate() did not finish within ${START_TIMEOUT_MS / 1000}s`,
            ),
          ),
        );
      }, START_TIMEOUT_MS);
      iframe.src = frameUrl(pluginId, {
        role: "background",
        v: summary.assetVersion ?? undefined,
      });
      container().appendChild(iframe);
    });

  /** Something needs the frame's live values while it is mounted. */
  const acquire = (): (() => void) => {
    needs++;
    lastUse = Date.now();
    void ensureFrame("a mounted part needs its values").catch(() => {});
    let released = false;
    return () => {
      if (released) return;
      released = true;
      needs--;
      lastUse = Date.now();
    };
  };
  const useNeed: UseNeed = () => {
    useEffect(() => acquire(), []);
  };
  /** Holds the frame only while the value is not known yet. */
  const useNeedUntil = (known: boolean) => {
    useEffect(() => (known ? undefined : acquire()), [known]);
  };

  /** Records shell-side user activation on the live background connection. */
  const markUserAsked = (userAsked: boolean) => {
    if (!userAsked) return;
    askedAt = Date.now();
    if (frame?.connection) frame.connection.lastInteraction = askedAt;
  };

  /** Keeps the frame up while a call runs, and notes a user's ask. */
  const holding = async <T,>(
    kind: string | undefined,
    work: (userAsked: boolean) => Promise<T>,
    options?: { passive?: boolean },
  ): Promise<T> => {
    pending++;
    lastUse = Date.now();
    const userAsked = Boolean(
      !options?.passive &&
      kind &&
      ASKING_KINDS.has(kind) &&
      hasUserActivation(),
    );
    markUserAsked(userAsked);
    try {
      return await work(userAsked);
    } finally {
      pending--;
      lastUse = Date.now();
    }
  };

  /** Calls a function the frame registered, starting the frame first. */
  const callFn = (
    rid: string,
    path: string,
    args: unknown[],
    options?: { passive?: boolean },
  ): Promise<unknown> => {
    const kind = registrations.get(rid)?.kind;
    return holding(
      kind,
      async (userAsked) => {
        await ensureFrame(`call ${kind ?? rid} ${path}`);
        const current = frame;
        const ref = current?.raw.has(rid)
          ? atPath(current.raw.get(rid), JSON.parse(path) as string[])
          : undefined;
        if (!current?.connection?.port || !isWireFn(ref)) {
          throw new Error("The plugin no longer has this function");
        }
        markUserAsked(userAsked);
        return await current.connection.port.importFn(ref)(...args);
      },
      options,
    );
  };

  const decodeLazy = (rid: string, raw: unknown) =>
    decode(markFunctions(raw), {
      importFn:
        (ref) =>
        (...args: unknown[]) =>
          callFn(rid, ref.$fn, args),
      icon: (ref) => decodeHostIconValue(ref),
      component: (ref: WireComponent) => ref,
    }) as Record<string, unknown>;

  const memo = (
    record: Registration,
    field: string,
    fn: unknown,
    fallback: unknown,
    mapArgs: (args: unknown[]) => unknown[] = (args) => args,
    keyOf: (args: unknown[]) => unknown[] = (args) => args,
  ): ((...args: unknown[]) => unknown) | undefined => {
    if (typeof fn !== "function") return undefined;
    const existing = record.memos.get(field);
    if (existing) return existing;
    const queryFn: AsyncFn = (...queryArgs) =>
      callFn(record.rid, JSON.stringify([field]), queryArgs, {
        passive: true,
      });
    const cache = new Map<string, unknown>();
    const inflight = new Set<string>();
    /** Keys whose answer failed, and when, so they are asked again. */
    const failedAt = new Map<string, number>();
    /** Failures in a row per key still showing the fallback. */
    const failures = new Map<string, number>();
    // Answers taken from the stored cache, not asked of a live frame yet.
    const stale = new Set<string>();
    // The last answer per host, shown while a changed host is asked again.
    const prefix = `${record.rid}\u0000${field}\u0000`;
    const lastForHost = new Map<string, unknown>();
    for (const [stored, value] of Object.entries(answers)) {
      if (!stored.startsWith(prefix)) continue;
      const slot = hostSlot(stored.slice(prefix.length));
      if (slot !== null) lastForHost.set(slot, value);
    }
    const trimCache = () => {
      while (cache.size > MEMO_LIMIT) {
        const oldest = cache.keys().next().value as string;
        cache.delete(oldest);
        failedAt.delete(oldest);
        failures.delete(oldest);
      }
    };
    /** Keeps an answer the frame gave for `key`. */
    const remember = (key: string, value: unknown) => {
      const stored = prefix + key;
      cache.set(key, value);
      failedAt.delete(key);
      failures.delete(key);
      const slot = hostSlot(key);
      if (slot !== null) lastForHost.set(slot, value);
      if (isPlainValue(value)) answers[stored] = value;
      else delete answers[stored];
      persist();
    };
    // Functions in an answer reach only the frame that answered. Once its
    // port is gone, a call asks again and runs the function at the same path,
    // refused if an id that was on that path changed.
    const rebind = (value: unknown, key: string, args: unknown[]): unknown => {
      const port = frame?.connection?.port ?? null;
      const sameIds = (next: unknown, path: string[]) =>
        path.every((_, depth) => {
          const before = atPath(value, path.slice(0, depth));
          if (before === null || typeof before !== "object") return true;
          if (!("id" in before)) return true;
          const after = atPath(next, path.slice(0, depth));
          return (
            after !== null &&
            typeof after === "object" &&
            (after as { id?: unknown }).id === (before as { id?: unknown }).id
          );
        });
      const walk = (item: unknown, path: string[]): unknown => {
        if (typeof item === "function") {
          return (...callArgs: unknown[]) =>
            holding(record.kind, async (userAsked) => {
              if (port && frame?.connection?.port === port) {
                return await (item as AsyncFn)(...callArgs);
              }
              const next = rebind(await queryFn(...args), key, args);
              remember(key, next);
              trimCache();
              scheduleRefresh(record);
              const target = atPath(next, path);
              if (typeof target !== "function" || !sameIds(next, path)) {
                throw new Error("The plugin no longer has this function");
              }
              markUserAsked(userAsked);
              return await (target as AsyncFn)(...callArgs);
            });
        }
        if (item === null || typeof item !== "object") return item;
        const proto = Object.getPrototypeOf(item);
        if (
          !Array.isArray(item) &&
          proto !== Object.prototype &&
          proto !== null
        ) {
          return item;
        }
        const out: Record<string, unknown> | unknown[] = Array.isArray(item)
          ? []
          : {};
        let changed = false;
        for (const [name, entry] of Object.entries(item)) {
          const next = walk(entry, [...path, name]);
          if (next !== entry) changed = true;
          (out as Record<string, unknown>)[name] = next;
        }
        return changed ? out : item;
      };
      return walk(value, []);
    };
    const ask = (key: string, args: unknown[]) => {
      if (inflight.has(key)) return;
      inflight.add(key);
      answerAsked();
      queryFn(...args)
        .then(
          (answer) => remember(key, rebind(answer, key, args)),
          () => {
            // A frame that stopped or timed out mid answer is asked again
            // later, not taken as a no for good, however often it fails.
            if (cache.has(key) && !failures.has(key)) return;
            const count = (failures.get(key) ?? 0) + 1;
            failures.set(key, count);
            if (!cache.has(key)) cache.set(key, fallback);
            failedAt.set(key, Date.now());
            // Redraw once the wait is over, so the next read asks again.
            setTimeout(() => scheduleRefresh(record), retryDelay(count) + 100);
          },
        )
        .finally(() => {
          inflight.delete(key);
          answerDone();
          trimCache();
          scheduleRefresh(record);
        });
    };
    // A host row asks every plugin's `when` on each render, so the key is
    // worked out once per host object instead of every time.
    const keys = new WeakMap<object, { key: string; args: unknown[] }>();
    const keyFor = (raw: unknown[]) => {
      const one =
        raw.length === 1 && raw[0] !== null && typeof raw[0] === "object"
          ? (raw[0] as object)
          : null;
      const hit = one ? keys.get(one) : undefined;
      if (hit) return hit;
      const args = mapArgs(raw);
      const made = { key: stableKey(keyOf(args)), args };
      if (one) keys.set(one, made);
      return made;
    };
    const sync = (...raw: unknown[]) => {
      const { key, args } = keyFor(raw);
      const stored = prefix + key;
      if (stale.has(key) && frame?.ready) {
        stale.delete(key);
        ask(key, args);
      }
      const failed = failedAt.get(key);
      if (
        failed !== undefined &&
        Date.now() - failed > retryDelay(failures.get(key) ?? 1)
      ) {
        failedAt.delete(key);
        ask(key, args);
      }
      if (cache.has(key)) return cache.get(key);
      if (stored in answers) {
        cache.set(key, answers[stored]);
        if (frame?.ready) ask(key, args);
        else stale.add(key);
        return answers[stored];
      }
      ask(key, args);
      const slot = hostSlot(key);
      return slot !== null && lastForHost.has(slot)
        ? lastForHost.get(slot)
        : fallback;
    };
    record.memos.set(field, sync);
    return sync;
  };

  const scheduleRefresh = (record: Registration) => {
    if (record.refreshQueued) return;
    const now = Date.now();
    record.refreshes = record.refreshes.filter((time) => now - time < 1000);
    if (record.refreshes.length >= REFRESH_LIMIT) {
      if (import.meta.env.DEV && record.refreshes.length === REFRESH_LIMIT) {
        console.warn(
          `[frame] ${pluginId}: ${record.kind} keeps getting new arguments, redraws paused`,
        );
      }
      record.refreshes.push(now);
      return;
    }
    record.refreshes.push(now);
    record.refreshQueued = true;
    queueRedraw(() => {
      if (!record.refreshQueued) return;
      record.refreshQueued = false;
      if (disposed || registrations.get(record.rid) !== record) return;
      // Registering the same id again replaces it, so lists redraw with the
      // answers the frame just gave.
      record.dispose = replay(record);
    });
  };

  const fit = (
    ref: unknown,
    how: Parameters<typeof framed>[2],
    adapt?: Parameters<typeof framed>[3],
    variant?: string,
  ) => framed(pluginId, ref, how, adapt, variant);

  const replay = (record: Registration): (() => void) => {
    const data = record.data;
    const m = (
      field: string,
      fallback: unknown,
      mapArgs?: (args: unknown[]) => unknown[],
      keyOf?: (args: unknown[]) => unknown[],
    ) => memo(record, field, data[field], fallback, mapArgs, keyOf);
    switch (record.kind) {
      case "railItem":
        return app.registerRailItem({
          ...data,
          useBadge: data.badgeKey
            ? () => {
                useNeed();
                return useFrameValue(pluginId, String(data.badgeKey)) as
                  number | null;
              }
            : undefined,
          useStatus: data.statusKey
            ? () => {
                useNeed();
                return useFrameValue(pluginId, String(data.statusKey));
              }
            : undefined,
        });
      case "panel":
        return app.registerPanel(
          data.id,
          fit(data.component, "fill", plainProps, "panel"),
          { keepMounted: data.keepMounted },
        );
      case "tab":
        return app.registerTab(
          data.id,
          fit(data.component, "fill", plainProps),
          {
            ...data,
            component: undefined,
            standalone: fit(data.standalone, "fill", plainProps),
            restore: m("restore", true, hostFirst),
            preload: undefined,
          },
        );
      case "companion":
        return app.registerCompanion(
          data.id,
          fit(data.component, "fill", companionProps(pluginId), "companion"),
          {
            ...data,
            component: undefined,
            when: m("when", false, tabAndHost, tabKey),
            useDefaults: data.defaultsKey
              ? () => {
                  const value = useFrameValue(
                    pluginId,
                    String(data.defaultsKey),
                  ) as Record<string, unknown> | undefined;
                  // Defaults change only with settings, which start the
                  // frame anyway, so a known value needs no frame.
                  useNeedUntil(value !== undefined);
                  return value ?? {};
                }
              : undefined,
          },
        );
      case "companionLayout":
        return app.registerCompanionLayout(
          data.tabType,
          m("resolve", {}, hostFirst),
        );
      case "hostEditorSection":
        return app.registerHostEditorSection({
          ...data,
          // Hidden until the frame answers, so a section for a protocol that
          // is off never flashes in.
          visible: m("visible", false),
          component: fit(
            data.component,
            "content",
            hostSectionProps,
            "hostEditor",
          ),
        });
      case "hostAction":
        return app.registerHostAction({
          ...data,
          when: m("when", false),
          label: m("label", undefined),
          items: m("items", undefined),
        });
      case "hostProtocol":
        return app.registerHostProtocol({ ...data });
      case "hostBadge":
        return app.registerHostBadge({
          id: data.id,
          order: data.order,
          when: m("when", false),
          useValue: data.valueKey
            ? hostTableValue(pluginId, String(data.valueKey), useNeed)
            : undefined,
        });
      case "hostTreeChildren": {
        const useRow = rowTableValue(pluginId, String(data.valueKey), useNeed);
        return app.registerHostTreeChildren({
          id: data.id,
          titleKey: data.titleKey,
          order: data.order,
          when: m("when", false),
          useChildren: (host) =>
            useRow({ hostId: host.id }, String(host.id)) as never,
        });
      }
      case "hostStatusIndicator":
        return app.registerHostStatusIndicator({
          id: data.id,
          order: data.order,
          when: m("when", false),
          useValue: hostTableValue(pluginId, String(data.valueKey), useNeed),
        });
      case "hostIcon":
        return app.registerHostIcon({
          id: data.id,
          order: data.order,
          when: m("when", false),
          useValue: hostTableValue(pluginId, String(data.valueKey), useNeed),
        });
      case "hostEditorToolbarItem":
        return app.registerHostEditorToolbarItem({
          id: data.id,
          order: data.order,
          when: m("when", false),
          useValue: hostTableValue(pluginId, String(data.valueKey), useNeed),
        });
      case "hostSection":
        return app.registerHostSection({
          ...data,
          when: m("when", false),
          component: fit(data.component, "content", plainProps),
        });
      case "hostContextMenuItem":
        return app.registerHostContextMenuItem({
          ...data,
          when: m("when", false),
        });
      case "paletteEntry":
        return app.registerPaletteEntry({ ...data, when: m("when", false) });
      case "paletteGroup":
        return app.registerPaletteGroup({ ...data });
      case "keybindingAction":
        return app.registerKeybindingAction({
          ...data,
          editor: fit(data.editor, "content", plainProps),
          summary: fit(data.summary, "inline", plainProps),
          validate: m("validate", null),
        });
      case "keybindingDefault":
        return app.registerKeybindingDefault({ ...data });
      case "dashboardCard":
        return app.registerDashboardCard({
          ...data,
          component: fit(data.component, "fill", plainProps, "card"),
        });
      case "extension": {
        const { pointId, components, ...rest } = data as Record<
          string,
          unknown
        > & { components?: Record<string, unknown> };
        const parts = components
          ? Object.fromEntries(
              Object.entries(components).map(([name, ref]) => [
                name,
                fit(ref, extensionFit(name), plainProps),
              ]),
            )
          : undefined;
        return app.registerExtension(pointId, { ...rest, components: parts });
      }
      case "settingsComponent":
        return app.registerSettingsComponent(
          data.componentId,
          fit(data.component, "content", plainProps),
        );
      case "action":
        return app.registerAction(data.id, data.handler, {
          permission: data.permission,
          private: data.private === true,
        });
      case "actionSlot":
        return app.declareActionSlot({ ...data });
      case "slotContribution": {
        const { slotId, component, valueKey, ...rest } = data;
        // Overlays draw inside the background frame, next to the code that
        // fills them.
        if (slotId === "shell.overlay") return () => {};
        return app.registerSlotContribution(slotId, {
          ...rest,
          component: component
            ? fit(component, { slot: String(slotId) }, plainProps)
            : undefined,
          useValue: valueKey
            ? rowTableValue(pluginId, String(valueKey), useNeed)
            : undefined,
          when: m("when", false, (args) => [scopedContext(args[0])]),
        });
      }
      case "onboardingStep":
        return app.registerOnboardingStep({
          ...data,
          component: fit(data.component, "fill", plainProps),
          when: m("when", false),
        });
      case "component":
        return app.registerComponent(
          data.id,
          fit(data.component, "content", plainProps),
        );
      case "loginEnrollment":
        return app.registerLoginMethod({
          id: data.id,
          titleKey: data.titleKey,
          enrollment: fit(data.enrollment, "content", plainProps),
        } as never);
      case "factorEnrollment":
        return app.registerSecondFactorUI({
          id: data.id,
          titleKey: data.titleKey,
          enrollment: fit(data.enrollment, "content", plainProps),
        } as never);
      case "sshAuthEditor":
        return app.registerSshAuthEditor({
          ...data,
          component: fit(data.component, "content", plainProps),
        });
      default:
        console.warn(
          `[plugins] ${pluginId}: unknown registration ${record.kind}`,
        );
        return () => {};
    }
  };

  /** A registration from the live frame (source) or from the cache. */
  const register = (payload: unknown, source: LiveFrame | null) => {
    const entry = payload as {
      rid?: unknown;
      kind?: unknown;
      data?: unknown;
    } | null;
    if (
      typeof entry?.rid !== "string" ||
      typeof entry.kind !== "string" ||
      !entry.data ||
      typeof entry.data !== "object"
    ) {
      return;
    }
    const rid = entry.rid;
    if (source) source.raw.set(rid, entry.data);
    const existing = registrations.get(rid);
    if (existing) {
      if (existing.kind === entry.kind && sameShape(existing.raw, entry.data)) {
        // Same as cached: its functions now reach this frame, no redraw.
        existing.raw = entry.data;
        return;
      }
      if (!source) return;
      dropRecord(rid);
    }
    const record: Registration = {
      rid,
      kind: entry.kind,
      raw: entry.data,
      data: decodeLazy(rid, entry.data),
      dispose: () => {},
      memos: new Map(),
      refreshQueued: false,
      refreshes: [],
    };
    try {
      record.dispose = replay(record);
      registrations.set(rid, record);
    } catch (error) {
      console.error(`[plugins] ${pluginId}: ${entry.kind} was refused`, error);
      return;
    }
    if (source) persist();
  };

  const dropRecord = (rid: string) => {
    const record = registrations.get(rid);
    if (!record) return;
    registrations.delete(rid);
    record.refreshQueued = false;
    try {
      record.dispose();
    } catch {
      // Already gone.
    }
  };

  // Settings may change what the plugin registers: let it look again.
  const onSettings = (event: Event) => {
    const detail = (event as CustomEvent).detail as { pluginId?: string };
    if (detail?.pluginId !== pluginId || frame || disposed) return;
    lastUse = Date.now();
    void ensureFrame("settings changed").catch(() => {});
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (persistTimer) clearTimeout(persistTimer);
    window.removeEventListener("termix:plugin-settings-changed", onSettings);
    setFrameDemand(pluginId, null);
    abortBoot?.(new Error("Plugin stopped"));
    stopFrame();
    for (const record of registrations.values()) record.refreshQueued = false;
    registrations.clear();
    handle.dispose();
    clearFrameValues(pluginId);
  };

  userKey = await currentUserKey();
  const cached = userKey
    ? await readCachedPlugin(userKey, pluginId, version)
    : null;

  window.addEventListener("termix:plugin-settings-changed", onSettings);
  setFrameDemand(pluginId, acquire);

  // What it registered last time shows at once, frame or not.
  if (cached) {
    Object.assign(answers, cached.answers);
    Object.assign(values, cached.values);
    for (const [key, value] of Object.entries(values)) {
      setFrameValue(pluginId, key, value);
    }
    for (const entry of cached.registrations) {
      register({ rid: entry.rid, kind: entry.kind, data: entry.raw }, null);
    }
    if (cached.live.length === 0) {
      return { handle, dispose, ready: Promise.resolve() };
    }
  }

  // Never cached (cold) or keeps working on its own (live): the frame boots
  // in the background and its parts appear as it reports them.
  const cold = !cached;
  const bootedAt = Date.now();
  // Booted only to learn the registrations: stop once they are stored and
  // the calls asked meanwhile are answered, unless something needs it.
  const settleCold = () => {
    if (disposed || !frame?.ready) return releaseHeld();
    if (isLive() || overlay || needs > 0) return releaseHeld();
    if (pending > 0 && Date.now() - bootedAt < COLD_ANSWER_MS) {
      setTimeout(settleCold, 250);
      return;
    }
    if (pending > 0) return releaseHeld();
    // Still finishing work it started in activate (polling, saving, ...).
    if (Date.now() - lastFrameCall < FRAME_BUSY_MS) {
      releaseHeld();
      return;
    }
    writeNow();
    stopFrame();
  };
  const ready = ensureFrame(cold ? "cold" : "live", !cold, cold).then(
    () => {
      if (cold) setTimeout(settleCold, COLD_LINGER_MS);
    },
    (error: unknown) => {
      dispose();
      throw error;
    },
  );
  ready.catch(() => {});
  if (cold) trackColdBoot(ready);
  return { handle, dispose, ready };
}
