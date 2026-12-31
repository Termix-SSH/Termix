import { pluginsChanged } from "@/lib/change-events";
import type { ResourceKey } from "i18next";
import type { FrontendModule, PluginManifest } from "@/app-api";
import i18n, { featureStrings, setPluginLocaleResolver } from "@/i18n/i18n";
import { importFeatureFrontend } from "@/registry/feature-frontends";
import { setGuestRuntime } from "./guest-runtime";
import { getPlugins, type PluginSummary } from "@/api/plugins-api";
import { seedInstalledPlugins } from "@/hooks/use-installed-plugins";
import { getBackendUrl } from "@/api/client";
import { createPluginApp, type PluginAppHandle } from "./app";
import { installPluginHostBridge, resetCurrentUserCache } from "./bridge";
import {
  getPluginRecord,
  getPluginStoreState,
  markPluginsSettled,
  setFrontendState,
  setPluginSummaries,
} from "@/registry/plugin-store";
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
}

interface PluginLoaderDeps {
  fetchPlugins: () => Promise<PluginSummary[]>;
  importFrontend: (summary: PluginSummary) => Promise<FrontendModule>;
  loadLocale: (
    summary: PluginSummary,
    file: string,
  ) => Promise<ResourceKey | null>;
}

const active = new Map<string, ActivePlugin>();
/** Bundle version that failed, so the same broken bundle is not retried. */
const failedVersions = new Map<string, string | null>();
let queue: Promise<void> = Promise.resolve();
let deps: PluginLoaderDeps | null = null;
let started = false;
let guestMode = false;
let afterSync: ((plugins: PluginSummary[]) => void) | undefined;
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

const defaultDeps: PluginLoaderDeps = {
  fetchPlugins: () =>
    getPlugins().then((list) => {
      seedInstalledPlugins(list);
      return list;
    }),

  // Only built-in features run in the page. Every plugin runs in frames.
  async importFrontend(summary) {
    return importFeatureFrontend(summary.id);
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
    });
    failedVersions.delete(summary.id);
    setFrontendState(summary.id, "active");
  } catch (error) {
    // A failed activate is still cleaned up, and its deactivate is not
    // called: it never finished starting.
    handle?.dispose();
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
      import("./frames/frame-plugins").then((frames) =>
        frames.startFramedPlugin(summary),
      ),
      FRAMED_ACTIVATE_TIMEOUT_MS,
      `activate() did not finish within ${FRAMED_ACTIVATE_TIMEOUT_MS / 1000}s`,
    );
    active.set(summary.id, {
      id: summary.id,
      assetVersion: summary.assetVersion ?? null,
      handle: { app: framed.handle.app, dispose: framed.dispose },
      module: { activate: () => {} },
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
    engine: { termix: "", api: "2" },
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

async function reconcile(summaries: PluginSummary[]): Promise<void> {
  setPluginSummaries(summaries);
  await loadNamespaces(summaries.filter(serverServesAssets));

  const { order, blocked } = orderForActivation(summaries);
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
  afterSync?.(summaries);
}

function isStarting(summary: PluginSummary): boolean {
  return summary.state === "loaded" || summary.state === "activating";
}

// A freshly started server lists its plugins a second or two before they
// run, so look often at first and the shell opens as soon as they do.
const STARTING_RETRY_FAST_MS = 250;
const STARTING_RETRY_FAST_TRIES = 20;
const STARTING_RETRY_MS = 3_000;
let startingRetry: ReturnType<typeof setTimeout> | null = null;
let startingTries = 0;

function scheduleStartingRetry(needed: boolean): void {
  if (!needed) startingTries = 0;
  if (!needed || startingRetry || guestMode) return;
  startingTries += 1;
  startingRetry = setTimeout(
    () => {
      startingRetry = null;
      void syncPlugins();
    },
    startingTries <= STARTING_RETRY_FAST_TRIES
      ? STARTING_RETRY_FAST_MS
      : STARTING_RETRY_MS,
  );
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

/** Fired by anything that changes plugin state, e.g. the admin toggle. */
let leavePluginsChanged: (() => void) | null = null;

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

/** Built-in features the login page draws before any of them is loaded. */
let loginBuiltIns = new Set<string>();

function installLocaleResolver(): void {
  setPluginLocaleResolver((namespace, _language, file) => {
    const summary = getPluginRecord(namespace)?.summary;
    if (!summary) {
      return loginBuiltIns.has(namespace)
        ? featureStrings(namespace, file)
        : Promise.resolve(null);
    }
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
  options: { retryFailed?: boolean; builtIns?: Iterable<string> } = {},
): Promise<void> {
  loginBuiltIns = new Set(options.builtIns ?? []);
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
 * public list, and nothing is refetched on focus. `afterSync` runs after
 * every sync, once the plugins on the list are active.
 */
export function startPluginRuntime(
  options: { guest?: boolean; afterSync?: typeof afterSync } = {},
): Promise<void> {
  if (options.afterSync) afterSync = options.afterSync;
  installPluginHostBridge();
  installLocaleResolver();
  if (options.guest) {
    guestMode = true;
    setGuestRuntime(true);
    if (!deps) configurePluginLoader({ fetchPlugins: fetchGuestPlugins });
    return syncPlugins();
  }

  if (!started && typeof window !== "undefined") {
    started = true;
    lastFocusSync = Date.now();
    leavePluginsChanged = pluginsChanged.subscribe(onPluginsChanged);
    window.addEventListener("focus", onFocus);
  }
  return syncPlugins();
}

/** Deactivates every plugin, on logout. */
export function stopPluginRuntime(): Promise<void> {
  resetCurrentUserCache();
  if (startingRetry) clearTimeout(startingRetry);
  startingRetry = null;
  startingTries = 0;
  if (started && typeof window !== "undefined") {
    started = false;
    leavePluginsChanged?.();
    window.removeEventListener("focus", onFocus);
  }
  return enqueue(async () => {
    for (const id of [...active.keys()].reverse()) await deactivate(id);
    dropFrameToken();
  });
}

/** Test seam. */
export async function resetPluginLoader(): Promise<void> {
  await stopPluginRuntime();
  deps = null;
  guestMode = false;
  afterSync = undefined;
  setGuestRuntime(false);
  queue = Promise.resolve();
  failedVersions.clear();
  booting.clear();
}
