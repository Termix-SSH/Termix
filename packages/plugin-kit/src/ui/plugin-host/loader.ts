import type { ResourceKey } from "i18next";
import type {
  FrontendModule,
  PluginManifest,
} from "@termix-ssh/plugin-sdk/frontend";
import i18n, { featureStrings, setPluginLocaleResolver } from "@/i18n/i18n";
import { importFeatureFrontend } from "@/features";
import { setGuestRuntime } from "./guest-runtime";
import { getPlugins, type PluginSummary } from "@/api/plugins-api";
import { getBackendUrl } from "@/main-axios";
import { createPluginApp, type PluginAppHandle } from "./app";
import { installPluginHostBridge, resetCurrentUserCache } from "./bridge";
import {
  getPluginRecord,
  getPluginStoreState,
  markPluginsSettled,
  setFrontendState,
  setPluginSummaries,
} from "./plugin-store";
import { syncHostFeatureTabs } from "@/settings/host-feature-tabs";
import {
  chosenLayoutId,
  loadLook,
  safeLayoutRequested,
} from "@/look/look-store";
import { BUILTIN_THEMES, setPluginThemes } from "@/look/theme-registry";
import { setPluginLayouts } from "@/look/layout-registry";
import { startFramedPlugin } from "./frames/frame-plugins";
import { reportFrameFailure } from "./frames/frame-failures";
import { dropFrameToken } from "./frames/frame-token";

/**
 * Loads plugin frontends into the running shell.
 *
 * After login, and whenever plugin state may have changed, it fetches
 * GET /plugins and reconciles: plugins that are now enabled are imported and
 * activated in dependency order, plugins that are no longer enabled are
 * deactivated and everything they registered is removed. No reload either way.
 *
 * A plugin whose import or activate throws is marked failed and cleaned up;
 * the others carry on.
 */

interface ActivePlugin {
  id: string;
  assetVersion: string | null;
  handle: PluginAppHandle;
  module: FrontendModule;
  cssLink: HTMLLinkElement | null;
}

export interface PluginLoaderDeps {
  fetchPlugins: () => Promise<PluginSummary[]>;
  importFrontend: (summary: PluginSummary) => Promise<FrontendModule>;
  loadLocale: (
    summary: PluginSummary,
    file: string,
  ) => Promise<ResourceKey | null>;
  /** Adds the plugin stylesheet; returns the element to remove later. */
  injectCss: (summary: PluginSummary) => HTMLLinkElement | null;
}

const active = new Map<string, ActivePlugin>();
/** Bundle version that failed, so the same broken bundle is not retried. */
const failedVersions = new Map<string, string | null>();
let queue: Promise<void> = Promise.resolve();
let deps: PluginLoaderDeps | null = null;
let started = false;
let guestMode = false;
/** Signed in with the full runtime: only the chosen layout's code loads. */
let gateLayouts = false;
/** Background frames still starting; boot waits on these. */
const booting = new Set<Promise<void>>();

function assetUrlWithVersion(
  pluginId: string,
  file: string,
  version: string | null | undefined,
): string {
  const query = version ? `?v=${encodeURIComponent(version)}` : "";
  return getBackendUrl(
    `/plugin-assets/${encodeURIComponent(pluginId)}/${file}${query}`,
  );
}

function assetUrl(summary: PluginSummary, file: string): string {
  return assetUrlWithVersion(summary.id, file, summary.assetVersion);
}

/** Absolute URL, so import() resolves it against the page, not this module. */
function absolute(url: string): string {
  return new URL(url, window.location.href).href;
}

const IMPORT_RETRY_DELAYS_MS = [500, 1500, 3000];

/**
 * A bundle asked for while its plugin is still starting (a slow desktop boot)
 * answers 404, and the browser then keeps that failure for the URL. So a
 * failed import is tried again a few times, each under a new URL.
 */
export async function importWithRetry<T>(
  url: string,
  load: (url: string) => Promise<T>,
  sleep: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const next =
      attempt === 0
        ? url
        : `${url}${url.includes("?") ? "&" : "?"}retry=${attempt}`;
    try {
      return await load(next);
    } catch (error) {
      // A bundle that loaded but threw is broken, not late.
      const fetchFailed =
        error instanceof TypeError &&
        /dynamically imported module|importing a module script/i.test(
          error.message,
        );
      if (!fetchFailed || attempt >= IMPORT_RETRY_DELAYS_MS.length) throw error;
      await sleep(IMPORT_RETRY_DELAYS_MS[attempt]);
    }
  }
}

const defaultDeps: PluginLoaderDeps = {
  fetchPlugins: getPlugins,

  async importFrontend(summary) {
    if (summary.builtIn) return importFeatureFrontend(summary.id);
    return importWithRetry(
      absolute(assetUrl(summary, "frontend.js")),
      (url) => import(/* @vite-ignore */ url) as Promise<FrontendModule>,
    );
  },

  async loadLocale(summary, file) {
    if (summary.builtIn) return featureStrings(summary.id, file);
    const hasFile = summary.locales?.includes(file);
    if (!hasFile) return null;
    const path = file === "en" ? "en.json" : `translated/${file}.json`;
    const response = await fetch(
      absolute(assetUrl(summary, `locales/${path}`)),
    );
    if (!response.ok) return null;
    return (await response.json()) as ResourceKey;
  },

  injectCss(summary) {
    if (summary.builtIn || !summary.css || typeof document === "undefined")
      return null;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = absolute(assetUrl(summary, "frontend.css"));
    link.dataset.plugin = summary.id;
    document.head.appendChild(link);
    return link;
  },
};

function currentDeps(): PluginLoaderDeps {
  return deps ?? defaultDeps;
}

/** Test seam: swaps how plugins are fetched, imported and localized. */
export function configurePluginLoader(next: Partial<PluginLoaderDeps>): void {
  deps = { ...defaultDeps, ...next };
}

function serverAllowsFrontend(summary: PluginSummary): boolean {
  return (
    summary.enabled &&
    summary.state !== "failed" &&
    summary.state !== "blocked" &&
    summary.state !== "safe-mode" &&
    !!summary.frontend
  );
}

/**
 * Enabled plugins in an order where each comes after its dependencies. A
 * cycle or a missing hard dependency leaves the plugin out, marked blocked.
 */
export function orderForActivation(summaries: PluginSummary[]): {
  order: PluginSummary[];
  blocked: Map<string, string>;
} {
  const byId = new Map(summaries.map((summary) => [summary.id, summary]));
  const order: PluginSummary[] = [];
  const blocked = new Map<string, string>();
  const state = new Map<string, "visiting" | "done">();

  const visit = (summary: PluginSummary): boolean => {
    const mark = state.get(summary.id);
    if (mark === "done") return !blocked.has(summary.id);
    if (mark === "visiting") {
      blocked.set(summary.id, "dependency cycle");
      return false;
    }
    state.set(summary.id, "visiting");

    for (const dependency of Object.keys(summary.dependencies ?? {})) {
      const target = byId.get(dependency);
      if (!target || !serverAllowsFrontend(target) || !visit(target)) {
        blocked.set(summary.id, `needs ${dependency}`);
      }
    }
    for (const dependency of Object.keys(summary.optionalDependencies ?? {})) {
      const target = byId.get(dependency);
      if (target && serverAllowsFrontend(target)) visit(target);
    }

    state.set(summary.id, "done");
    if (blocked.has(summary.id)) return false;
    order.push(summary);
    return true;
  };

  for (const summary of summaries) {
    if (serverAllowsFrontend(summary)) visit(summary);
  }
  return { order, blocked };
}

async function deactivate(pluginId: string): Promise<void> {
  const plugin = active.get(pluginId);
  if (!plugin) return;
  active.delete(pluginId);
  try {
    await plugin.module.deactivate?.();
  } catch (error) {
    console.error(`[plugins] ${pluginId}: deactivate threw`, error);
  }
  // Runs even when deactivate threw or does not exist.
  plugin.handle.dispose();
  plugin.cssLink?.remove();
  setFrontendState(pluginId, "inactive");
}

const ACTIVATE_TIMEOUT_MS = 15_000;
/**
 * A framed plugin may wait for a boot slot first; its frame has its own
 * start limit once it gets one.
 */
const FRAMED_ACTIVATE_TIMEOUT_MS = 3 * 60_000;

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function activate(summary: PluginSummary): Promise<void> {
  const loader = currentDeps();
  setFrontendState(summary.id, "loading");

  let cssLink: HTMLLinkElement | null = null;
  let handle: PluginAppHandle | null = null;
  if (summary.frontendIsolation === "frame") {
    await activateFramed(summary);
    return;
  }
  try {
    const module = await loader.importFrontend(summary);
    if (typeof module?.activate !== "function") {
      throw new Error("frontend entry does not export activate(app)");
    }
    cssLink = loader.injectCss(summary);
    handle = createPluginApp(
      summary.id,
      manifestFor(summary),
      summary.contributes,
      { guest: guestMode },
    );
    // A plugin whose activate never settles would hold up every plugin
    // queued after it, so it fails instead.
    await withTimeout(
      Promise.resolve(module.activate(handle.app)),
      ACTIVATE_TIMEOUT_MS,
      `activate() did not finish within ${ACTIVATE_TIMEOUT_MS / 1000}s`,
    );
    active.set(summary.id, {
      id: summary.id,
      assetVersion: summary.assetVersion ?? null,
      handle,
      module,
      cssLink,
    });
    failedVersions.delete(summary.id);
    setFrontendState(summary.id, "active");
  } catch (error) {
    // A failed activate is still cleaned up, and its deactivate is not
    // called: it never finished starting.
    handle?.dispose();
    cssLink?.remove();
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[plugins] ${summary.id} failed to start`, error);
    failedVersions.set(summary.id, summary.assetVersion ?? null);
    setFrontendState(summary.id, "failed", message);
  }
}

/**
 * A plugin whose UI runs in sandboxed frames: nothing is imported into the
 * page. Its background frame runs activate and reports what it registered.
 */
async function activateFramed(summary: PluginSummary): Promise<void> {
  // Frames need a session. Before sign-in the login screen draws auth
  // plugins from what their backends describe, and only their strings load.
  if (preLoginMode) return;
  try {
    const framed = await withTimeout(
      startFramedPlugin(summary),
      FRAMED_ACTIVATE_TIMEOUT_MS,
      `activate() did not finish within ${FRAMED_ACTIVATE_TIMEOUT_MS / 1000}s`,
    );
    active.set(summary.id, {
      id: summary.id,
      assetVersion: summary.assetVersion ?? null,
      handle: { app: framed.handle.app, dispose: framed.dispose },
      module: { activate: () => {} },
      cssLink: null,
    });
    failedVersions.delete(summary.id);
    setFrontendState(summary.id, "active");
    const boot = framed.ready.then(
      () => {},
      () => {},
    );
    booting.add(boot);
    void boot.then(() => booting.delete(boot));
    // A frame still booting does not hold activation; if it fails, say so.
    framed.ready.catch((error: unknown) => {
      if (active.get(summary.id)?.handle.dispose !== framed.dispose) return;
      active.delete(summary.id);
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[plugins] ${summary.id} failed to start`, error);
      failedVersions.set(summary.id, summary.assetVersion ?? null);
      setFrontendState(summary.id, "failed", message);
      reportFrameFailure(summary.name || summary.id, message);
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[plugins] ${summary.id} failed to start`, error);
    failedVersions.set(summary.id, summary.assetVersion ?? null);
    setFrontendState(summary.id, "failed", message);
    reportFrameFailure(summary.name || summary.id, message);
  }
}

/** The manifest subset the browser has. The full one stays on the server. */
function manifestFor(summary: PluginSummary): PluginManifest {
  return {
    id: summary.id,
    name: summary.name,
    version: summary.version,
    description: "",
    author: { name: "" },
    license: "",
    category: "",
    engine: { termix: "", api: "1" },
    capabilities: summary.capabilities ?? [],
    dependencies: summary.dependencies,
    optionalDependencies: summary.optionalDependencies,
    contributes: summary.contributes as PluginManifest["contributes"],
    icon: summary.icon,
  };
}

const loadedNamespaceVersions = new Map<string, string>();

async function loadNamespaces(summaries: PluginSummary[]): Promise<void> {
  // Only a plugin that is new or was upgraded while the app was open needs
  // its strings fetched again.
  const ids = summaries
    .filter(
      (summary) =>
        loadedNamespaceVersions.get(summary.id) !== namespaceVersion(summary),
    )
    .map((summary) => summary.id);
  if (ids.length === 0) return;
  await i18n.reloadResources(undefined, ids).catch(() => {});
  await i18n.loadNamespaces(ids).catch(() => {});
  for (const summary of summaries) {
    loadedNamespaceVersions.set(summary.id, namespaceVersion(summary));
  }
}

/** The server only serves assets of a running plugin. */
function serverServesAssets(summary: PluginSummary): boolean {
  return summary.enabled && (!summary.state || summary.state === "active");
}

function namespaceVersion(summary: PluginSummary): string {
  return `${summary.version}|${summary.assetVersion ?? ""}`;
}

/** Puts every running plugin's themes and every enabled plugin's layouts on offer. */
function syncLooks(summaries: PluginSummary[]): void {
  const fallback = (mode: "light" | "dark") =>
    BUILTIN_THEMES.find((theme) => theme.id === mode)!.swatch;
  setPluginThemes(
    summaries.filter(serverServesAssets).flatMap((summary) =>
      summary.themeVersion
        ? (summary.contributes?.themes ?? []).map((theme) => ({
            id: theme.id,
            label: theme.label,
            mode: theme.mode,
            swatch: theme.swatch ?? fallback(theme.mode),
            pluginId: summary.id,
            cssHref: assetUrlWithVersion(
              summary.id,
              `_themes/${theme.id}.css`,
              summary.themeVersion,
            ),
          }))
        : [],
    ),
  );
  setPluginLayouts(
    summaries
      .filter((summary) => summary.enabled)
      .flatMap((summary) =>
        (summary.contributes?.layouts ?? []).map((layout) => ({
          id: layout.id,
          label: layout.label,
          description: layout.description,
          defaultTheme: layout.defaultTheme,
          pluginId: summary.id,
        })),
      ),
  );
}

/**
 * A layout plugin's code runs only while one of its layouts is the one
 * shown, and never in the repair view, so a broken layout cannot break the
 * way out of it.
 */
async function withoutUnchosenLayouts(
  summaries: PluginSummary[],
): Promise<PluginSummary[]> {
  if (!gateLayouts) return summaries;
  await loadLook();
  const chosen = safeLayoutRequested() ? null : chosenLayoutId();
  return summaries.map((summary) => {
    const layouts = summary.contributes?.layouts ?? [];
    if (layouts.length === 0) return summary;
    if (layouts.some((layout) => layout.id === chosen)) return summary;
    if (
      summary.frontend &&
      getPluginRecord(summary.id)?.frontend !== "inactive"
    )
      setFrontendState(summary.id, "inactive");
    return { ...summary, frontend: false };
  });
}

async function reconcile(summaries: PluginSummary[]): Promise<void> {
  setPluginSummaries(summaries);
  syncLooks(summaries);
  await loadNamespaces(summaries.filter(serverServesAssets));

  const { order, blocked } = orderForActivation(
    await withoutUnchosenLayouts(summaries),
  );
  const wanted = new Map(order.map((summary) => [summary.id, summary]));

  // Dependents go first, so nothing outlives what it depends on.
  for (const id of [...active.keys()].reverse()) {
    const next = wanted.get(id);
    const current = active.get(id)!;
    if (!next || (next.assetVersion ?? null) !== current.assetVersion) {
      await deactivate(id);
    }
  }

  for (const [id, reason] of blocked) {
    if (getPluginRecord(id)?.frontend !== "blocked") {
      setFrontendState(id, "blocked", reason);
    }
  }

  // A plugin that was switched off gets a fresh attempt when it comes back.
  for (const id of [...failedVersions.keys()]) {
    if (!wanted.has(id)) failedVersions.delete(id);
  }

  // The server serves no assets of a plugin it is still starting, so wait for
  // it, and for anything that depends on it, and look again shortly.
  const waiting = new Set<string>();
  for (const summary of order) {
    const deps = Object.keys(summary.dependencies ?? {});
    if (isStarting(summary) || deps.some((id) => waiting.has(id))) {
      waiting.add(summary.id);
      if (!active.has(summary.id)) setFrontendState(summary.id, "loading");
    }
  }
  await activateConcurrently(order.filter((s) => !waiting.has(s.id)));
  scheduleStartingRetry(waiting.size > 0);
  // After activation, so a plugin that registered its own host editor
  // section is not given a second, generated one.
  syncHostFeatureTabs(summaries);
}

function isStarting(summary: PluginSummary): boolean {
  return summary.state === "loaded" || summary.state === "activating";
}

const STARTING_RETRY_MS = 3_000;
let startingRetry: ReturnType<typeof setTimeout> | null = null;

function scheduleStartingRetry(needed: boolean): void {
  if (!needed || startingRetry || guestMode) return;
  startingRetry = setTimeout(() => {
    startingRetry = null;
    void syncPlugins();
  }, STARTING_RETRY_MS);
}

/**
 * Activates every plugin in `order`, running independent plugins in
 * parallel instead of one at a time. Each plugin still waits for its own
 * hard dependencies to finish activating first (success or failure - a
 * blocked or failed dependency must not hang its dependents forever).
 */
async function activateConcurrently(order: PluginSummary[]): Promise<void> {
  const byId = new Map(order.map((summary) => [summary.id, summary]));
  const started = new Map<string, Promise<void>>();

  const run = (summary: PluginSummary): Promise<void> => {
    const existing = started.get(summary.id);
    if (existing) return existing;

    const task = (async () => {
      const dependencyIds = Object.keys(summary.dependencies ?? {});
      await Promise.all(
        dependencyIds.map((id) => {
          const dependency = byId.get(id);
          return dependency ? run(dependency) : Promise.resolve();
        }),
      );

      if (active.has(summary.id)) return;
      // Do not retry a bundle that already failed until it changes.
      if (
        failedVersions.has(summary.id) &&
        failedVersions.get(summary.id) === (summary.assetVersion ?? null)
      ) {
        setFrontendState(
          summary.id,
          "failed",
          getPluginRecord(summary.id)?.error,
        );
        return;
      }
      await activate(summary);
    })();

    started.set(summary.id, task);
    return task;
  };

  await Promise.all(order.map(run));
}

function enqueue(task: () => Promise<void>): Promise<void> {
  queue = queue.then(task, task);
  return queue;
}

/**
 * Fetches plugin state and brings the loaded frontends in line with it. Safe
 * to call as often as needed; calls run one after another.
 */
export function syncPlugins(summaries?: PluginSummary[]): Promise<void> {
  return enqueue(async () => {
    let list = summaries;
    if (!list) {
      try {
        list = await currentDeps().fetchPlugins();
      } catch (error) {
        console.error("[plugins] could not load the plugin list", error);
        // The shell must not wait on plugins forever.
        if (!getPluginStoreState().loaded) setPluginSummaries([]);
        markPluginsSettled();
        return;
      }
    }
    // A full sync means someone is signed in, so frames may start now.
    preLoginMode = false;
    await reconcile(list);
    markPluginsSettled();
  });
}

/**
 * Resolves once every background frame has started and no plugin is still
 * waiting for the server to start it, so the shell opens complete.
 */
export async function pluginsBooted(): Promise<void> {
  for (;;) {
    await queue;
    if (booting.size > 0) {
      await Promise.all([...booting]);
      continue;
    }
    if (!startingRetry) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** Tries a plugin's frontend again even though this bundle failed before. */
export function retryPluginFrontend(pluginId: string): Promise<void> {
  failedVersions.delete(pluginId);
  return syncPlugins();
}

/** Fired by anything that changes plugin state, e.g. the admin toggle. */
const PLUGINS_CHANGED_EVENT = "termix:plugins-changed";

let lastFocusSync = 0;
const FOCUS_SYNC_INTERVAL_MS = 30_000;

function onPluginsChanged() {
  void syncPlugins();
}

// Sent by scripts/dev.mjs after it rebuilt a plugin or restarted the backend.
import.meta.hot?.on("termix:plugins-reloaded", () => {
  if (started) void syncPlugins();
});

function onFocus() {
  const now = Date.now();
  if (now - lastFocusSync < FOCUS_SYNC_INTERVAL_MS) return;
  lastFocusSync = now;
  void syncPlugins();
}

function installLocaleResolver(): void {
  setPluginLocaleResolver((namespace, _language, file) => {
    const summary = getPluginRecord(namespace)?.summary;
    if (!summary) return Promise.resolve(null);
    return currentDeps().loadLocale(summary, file);
  });
}

async function fetchGuestPlugins(): Promise<PluginSummary[]> {
  const response = await fetch(
    getBackendUrl("/plugin-api/core/plugins/public"),
  );
  if (!response.ok) return [];
  const body = (await response.json()) as unknown;
  return Array.isArray(body) ? (body as PluginSummary[]) : [];
}

let guestViewsRequest: Promise<string[]> | null = null;

/**
 * The `?view=` names enabled guest plugins serve to anonymous pages, so the
 * entry point can tell a guest link from a signed-in full-screen view
 * without knowing any plugin.
 */
export function fetchGuestViews(): Promise<string[]> {
  guestViewsRequest ??= fetchGuestPlugins()
    .then((plugins) =>
      plugins.flatMap(
        (plugin) =>
          (plugin.contributes as { guestViews?: string[] } | undefined)
            ?.guestViews ?? [],
      ),
    )
    .catch(() => []);
  return guestViewsRequest;
}

let preLoginMode = false;

async function fetchPreLoginPlugins(): Promise<PluginSummary[]> {
  const response = await fetch(
    getBackendUrl("/plugin-api/core/plugins/public-manifest"),
  );
  if (!response.ok) return [];
  const body = (await response.json()) as unknown;
  return Array.isArray(body) ? (body as PluginSummary[]) : [];
}

/**
 * Loads the plugins the login screen needs (login methods and second
 * factors) before anyone has signed in. After sign-in the full runtime
 * reconciles, keeping these active when their bundle has not changed.
 */
export async function startPreLoginPlugins(
  options: { retryFailed?: boolean } = {},
): Promise<void> {
  installPluginHostBridge();
  let list: PluginSummary[];
  try {
    list = await fetchPreLoginPlugins();
  } catch {
    return;
  }
  if (list.length === 0 || started) return;
  installLocaleResolver();
  await enqueue(async () => {
    // Once signed in the full sync owns the list, and reconciling this
    // subset would unload everything else. Auth remounts during the
    // post-login fade, so this runs after sign-in every time.
    if (started) return;
    preLoginMode = true;
    if (options.retryFailed) {
      for (const plugin of list) failedVersions.delete(plugin.id);
    }
    await reconcile(list);
    markPluginsSettled();
  });
}

/**
 * Starts the runtime. Idempotent. `guest` is for anonymous pages (shared
 * session links): only plugins declaring contributes.guest load, from the
 * public list, and nothing is refetched on focus.
 */
export function startPluginRuntime(
  options: { guest?: boolean } = {},
): Promise<void> {
  installPluginHostBridge();
  installLocaleResolver();
  if (options.guest) {
    guestMode = true;
    setGuestRuntime(true);
    if (!deps) configurePluginLoader({ fetchPlugins: fetchGuestPlugins });
    return syncPlugins();
  }

  gateLayouts = true;
  if (!started && typeof window !== "undefined") {
    started = true;
    lastFocusSync = Date.now();
    window.addEventListener(PLUGINS_CHANGED_EVENT, onPluginsChanged);
    window.addEventListener("focus", onFocus);
  }
  return syncPlugins();
}

/** Deactivates every plugin, on logout. */
export function stopPluginRuntime(): Promise<void> {
  resetCurrentUserCache();
  gateLayouts = false;
  if (startingRetry) clearTimeout(startingRetry);
  startingRetry = null;
  if (started && typeof window !== "undefined") {
    started = false;
    window.removeEventListener(PLUGINS_CHANGED_EVENT, onPluginsChanged);
    window.removeEventListener("focus", onFocus);
  }
  return enqueue(async () => {
    for (const id of [...active.keys()].reverse()) await deactivate(id);
    dropFrameToken();
  });
}

export function isPluginFrontendActive(pluginId: string): boolean {
  return active.has(pluginId);
}

/** Test seam. */
export async function resetPluginLoader(): Promise<void> {
  await stopPluginRuntime();
  deps = null;
  guestMode = false;
  setGuestRuntime(false);
  queue = Promise.resolve();
  failedVersions.clear();
  booting.clear();
}
