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

import type { AsyncFn } from "@/plugin-host/frames/frame-views";
import type { FrameConnection } from "@/plugin-host/frames/frame-connection-types";
import { frameUrl } from "@/plugin-host/frames/frame-url";
import { retryDelay } from "@/lib/wait";
import {
  hashText,
  atPath,
  markFunctions,
  hostSlot,
  stableKey,
  sameShape,
} from "./frame-args";
import {
  runningFrames,
  takeFrameSlot,
  trimIdleFrames,
  COLD_LINGER_MS,
} from "./frame-slots";
import { createReplay, type Registration, type UseNeed } from "./frame-replay";
import { useEffect } from "react";
import type { PluginSummary } from "@/api/plugins-api";
import type { PluginManifest } from "@/app-api";
import { isWireFn, type WireComponent } from "@/plugin-frame/protocol";
import { decode } from "@/plugin-frame/wire";
import { decodeHostIconValue } from "./host-icons";
import { answerAsked, answerDone } from "./answer-pending";
import { getUserInfo } from "@/api/auth-api";
import { isElectron } from "@/lib/electron";
import { loadMyPermissions } from "@/hooks/use-permissions";
import { createPluginApp, type PluginAppHandle } from "../app";
import { connectFrame } from "./frame-connection";
import { SANDBOX } from "./PluginFrameView";
import { FRAME_ALLOW } from "./frame-allow";
import { clearFrameValues, getFrameValue, setFrameValue } from "./frame-values";
import { setFrameDemand } from "./frame-demand";
import {
  isPlainValue,
  readCachedPlugin,
  trimAnswers,
  writeCachedPlugin,
} from "./registration-cache";
import { trackColdBoot } from "./cold-boot";
import { frameBlockedReason } from "./frames-blocked";
import { isGuestRuntime } from "../guest-runtime";
import { hasUserActivation } from "./user-activation";
export {
  MAX_STARTING_FRAMES,
  COLD_LINGER_MS,
  resetFrameSlots,
} from "./frame-slots";

const START_TIMEOUT_MS = 20_000;
const MEMO_LIMIT = 500;
/** How long a failed answer counts as the fallback before it is asked again. */
const ANSWER_RETRY_MS = 5_000;
/** Longest wait between asks for an answer that keeps failing. */
const ANSWER_RETRY_MAX_MS = 60_000;
/** The wait after an answer failed `count` times in a row. */
const answerRetryDelay = (count: number) =>
  retryDelay(count - 1, ANSWER_RETRY_MS, ANSWER_RETRY_MAX_MS);

/**
 * A background frame with no live work, nothing on screen needing it and no
 * calls of its own stops after this long unused. Its answers stay cached.
 */
export const FRAME_IDLE_MS = 15_000;
const IDLE_CHECK_MS = 5_000;
/** A frame that called the shell this recently is still working. */
export const FRAME_BUSY_MS = 3_000;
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
/** Parts one plugin may register, far more than any real one does. */
const MAX_REGISTRATIONS = 2_000;

interface FramedPlugin {
  handle: PluginAppHandle;
  dispose: () => void;
  /**
   * Settles once a frame started at boot reported. The app does not wait
   * for it; a rejection means the plugin could not start.
   */
  ready: Promise<void>;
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
  "position:fixed;inset:0;width:100vw;height:100vh;border:0;opacity:1;pointer-events:auto;z-index:60;background:transparent;";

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
/** Longest a cold frame keeps its slot while it still answers calls. */
const COLD_ANSWER_MS = 5_000;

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
      iframe.style.cssText = HIDDEN_STYLE;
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
  const holding = async <T>(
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
            setTimeout(
              () => scheduleRefresh(record),
              answerRetryDelay(count) + 100,
            );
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
        Date.now() - failed > answerRetryDelay(failures.get(key) ?? 1)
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

  const replay = createReplay({
    pluginId,
    app: handle.app as unknown as Record<
      string,
      (...args: unknown[]) => () => void
    >,
    memo,
    useNeed,
    useNeedUntil,
  });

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
    if (registrations.size >= MAX_REGISTRATIONS) return;
    try {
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
