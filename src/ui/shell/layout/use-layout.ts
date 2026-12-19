import { getBasePath } from "@/lib/base-path";
import { useSyncExternalStore } from "react";
import { getUiPreferences, saveUiPreferences } from "@/api/ui-preferences-api";
import { setFirstToolPreference } from "@/sidebar/host-contributions";
import {
  DEFAULT_PAGE_PINS,
  moveOldPins,
  resolveLayout,
  sanitizeLayout,
  sanitizePinnedPages,
  type LayoutSettings,
  type StoredLayout,
} from "./layout-settings";

/**
 * The user's layout and pinned pages. Painted from this browser's copy at
 * once, then from the server, which is the one that follows the user to
 * other devices. Changes apply right away and are saved in the background.
 */

let cacheKey = "";
let revision = 0;
type Changes = Partial<{ layout: true; pinned: true }>;
let dirty: Changes = {};
let saving = false;
let generation = 0;
let retry: ReturnType<typeof setTimeout> | undefined;
let detach = () => {};

interface State {
  stored: StoredLayout;
  layout: LayoutSettings;
  pinned: string[];
  /** The user saved their own pins, so older defaults no longer apply. */
  pinnedSet: boolean;
}

interface Cached {
  layout: unknown;
  /** Pins in the current shape. */
  pins: unknown;
  /** Pins from builds where Hosts was fixed at the top. */
  pinned: unknown;
  dirty: Changes;
}

function readCache(): Partial<Cached> {
  try {
    const raw = localStorage.getItem(cacheKey);
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Saved pins, or older pins moved to the current shape. */
export function readPins(
  pins: unknown,
  oldPins: unknown,
): string[] | undefined {
  const saved = sanitizePinnedPages(pins);
  if (saved) return saved;
  const old = sanitizePinnedPages(oldPins);
  return old && moveOldPins(old);
}

function build(layout: unknown, pins?: unknown, oldPins?: unknown): State {
  const stored = sanitizeLayout(layout) ?? {};
  const saved = readPins(pins, oldPins);
  return {
    stored,
    layout: resolveLayout(stored),
    pinned: saved ?? [...DEFAULT_PAGE_PINS],
    pinnedSet: saved !== undefined,
  };
}

let state: State = build(undefined);
const listeners = new Set<() => void>();

function publish(next: State) {
  state = next;
  setFirstToolPreference(next.layout.firstTool);
  for (const listener of listeners) listener();
}

function cache() {
  try {
    localStorage.setItem(
      cacheKey,
      JSON.stringify({
        layout: state.stored,
        pins: state.pinnedSet ? state.pinned : undefined,
        dirty,
      }),
    );
  } catch {
    // Saving to the server still works in private browsing.
  }
}

async function flush() {
  if (!cacheKey || saving || !Object.keys(dirty).length) return;
  const account = generation;
  const patch = dirty;
  const snapshot = state;
  const body: Parameters<typeof saveUiPreferences>[0] = {};
  if (patch.layout) body.layout = snapshot.stored;
  if (patch.pinned) body.pagePins = snapshot.pinned;
  saving = true;
  try {
    await saveUiPreferences(body);
    if (account !== generation) return;
    if (snapshot.stored === state.stored && patch.layout) delete dirty.layout;
    if (snapshot.pinned === state.pinned && patch.pinned) delete dirty.pinned;
    cache();
    saving = false;
    void flush();
  } catch {
    if (account !== generation) return;
    saving = false;
    clearTimeout(retry);
    retry = setTimeout(() => void flush(), 5000);
  }
}

function set(next: State, changed: Changes) {
  publish(next);
  if (!cacheKey) return;
  revision++;
  dirty = { ...dirty, ...changed };
  cache();
  void flush();
}

/** Attach the signed-in account. Refresh from the server when a device returns. */
export function loadLayout(username: string) {
  detach();
  const key =
    "termix_layout_v1:" +
    encodeURIComponent(getBasePath()) +
    ":" +
    encodeURIComponent(username);
  cacheKey = key;
  revision++;
  generation++;
  saving = false;
  const cached = readCache();
  dirty = cached.dirty ?? {};
  publish(build(cached.layout, cached.pins, cached.pinned));

  const refresh = async () => {
    if (document.visibilityState === "hidden") return;
    if (Object.keys(dirty).length) {
      void flush();
      return;
    }
    const at = ++revision;
    try {
      const prefs = await getUiPreferences();
      if (revision !== at || cacheKey !== key) return;
      const next = build(prefs.layout, prefs.pagePins, prefs.pinnedPages);
      publish(next);
      localStorage.setItem(
        key,
        JSON.stringify({
          layout: next.stored,
          pins: next.pinnedSet ? next.pinned : undefined,
        }),
      );
    } catch {
      // Retry on focus.
    }
  };
  const storage = (event: StorageEvent) => {
    if (event.key !== key) return;
    revision++;
    const cached = readCache();
    publish(build(cached.layout, cached.pins, cached.pinned));
  };
  void refresh();
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("storage", storage);
  detach = () => {
    window.removeEventListener("storage", storage);
    document.removeEventListener("visibilitychange", refresh);
    clearTimeout(retry);
    generation++;
    cacheKey = "";
    revision++;
    publish(build(undefined));
    detach = () => {};
  };
  return detach;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useLayout(): LayoutSettings {
  return useSyncExternalStore(
    subscribe,
    () => state.layout,
    () => state.layout,
  );
}

export function getLayout(): LayoutSettings {
  return state.layout;
}

export function setLayout(patch: Partial<LayoutSettings>): void {
  const stored = sanitizeLayout({ ...state.layout, ...patch }) ?? {};
  set({ ...state, stored, layout: resolveLayout(stored) }, { layout: true });
}

/** Back to layout A. Pinned pages are the user's content and stay. */
export function resetLayout(): void {
  set({ ...state, stored: {}, layout: resolveLayout({}) }, { layout: true });
}

export function usePinnedPages(): string[] {
  return useSyncExternalStore(
    subscribe,
    () => state.pinned,
    () => state.pinned,
  );
}

/** Whether the user saved their own pins yet. */
export function usePinnedPagesSet(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => state.pinnedSet,
    () => state.pinnedSet,
  );
}

export function setPinnedPages(pinned: string[]): void {
  const next = sanitizePinnedPages(pinned) ?? [];
  set({ ...state, pinned: next, pinnedSet: true }, { pinned: true });
}

/** Pins or unpins one page, starting from the list the user sees now. */
export function togglePinnedPage(
  id: string,
  current: string[] = state.pinned,
): void {
  setPinnedPages(
    current.includes(id)
      ? current.filter((other) => other !== id)
      : [...current, id],
  );
}

/** For tests. */
export function resetLayoutStore(): void {
  detach();
  publish(build(undefined));
}
