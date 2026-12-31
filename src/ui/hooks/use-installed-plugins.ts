import { pluginsChanged } from "@/lib/change-events";
import { createListeners } from "@/lib/listeners";
import { useEffect, useState } from "react";
import { getPlugins, type PluginSummary } from "@/api/plugins-api";

// Shared by every caller so a screen using the hook many times sends one
// request, and a screen opened later starts from the last list.
let latest: PluginSummary[] | null = null;
let loadedAt = 0;
let inflight: Promise<PluginSummary[]> | null = null;
let generation = 0;
const listeners = createListeners<[PluginSummary[]]>();
// Changes announce themselves, so a list this new is not asked for again.
const FRESH_MS = 5000;

function refresh(): Promise<PluginSummary[]> {
  if (inflight) return inflight;
  const current = generation;
  const request = getPlugins()
    .then((loaded) => {
      if (current === generation) {
        latest = loaded;
        loadedAt = Date.now();
        listeners.emit(loaded);
      }
      return loaded;
    })
    .finally(() => {
      if (inflight === request) inflight = null;
    });
  inflight = request;
  return request;
}

function onPluginsChanged() {
  // A change made while a request was running must not keep the old answer.
  generation++;
  inflight = null;
  loadedAt = 0;
  if (listeners.size() > 0) void refresh().catch(() => {});
}

let watching = false;

/** Shares a list read elsewhere (the plugin loader), so hooks skip a request. */
export function seedInstalledPlugins(plugins: PluginSummary[]): void {
  latest = plugins;
  loadedAt = Date.now();
  listeners.emit(plugins);
}

/** Forgets the shared list. For tests. */
export function resetInstalledPluginsCache(): void {
  latest = null;
  loadedAt = 0;
  inflight = null;
  generation++;
}

/**
 * Every installed plugin, read again whenever one is enabled, disabled,
 * installed or removed, so what a plugin adds shows up without a reload.
 */
export function useInstalledPlugins(): PluginSummary[] {
  const [plugins, setPlugins] = useState<PluginSummary[]>(() => latest ?? []);

  useEffect(() => {
    const leave = listeners.subscribe(setPlugins);
    if (!watching) {
      watching = true;
      pluginsChanged.subscribe(onPluginsChanged);
    }
    if (latest) setPlugins(latest);
    if (!latest || Date.now() - loadedAt > FRESH_MS) {
      void refresh().catch(() => {});
    }
    return leave;
  }, []);

  return plugins;
}
