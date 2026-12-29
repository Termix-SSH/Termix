/**
 * The plugins and built-in features that are loaded, for code below the
 * runtime. runtime.ts sets them once it has a loader.
 */

import type { PluginModule } from "@termix-ssh/plugin-sdk/backend";
import type { DisposableBag } from "./disposables.js";
import type { KeyTier } from "./trust.js";
import type { PluginManifest } from "./manifest.js";

export interface PluginHandle {
  module: PluginModule;
  bag: DisposableBag;
}

type PluginState =
  | "loaded"
  | "activating"
  | "active"
  | "stopping"
  | "stopped"
  | "blocked"
  | "failed";

/** "builtin" is a feature that is part of core and runs in its process. */
export type PluginSource = "bundled" | "user" | "builtin";

export interface LoadedPlugin {
  id: string;
  dir: string;
  source: PluginSource;
  manifest: PluginManifest;
  state: PluginState;
  handle: PluginHandle | null;
  lastError: string | null;
  /** Timestamps of recent runtime errors, trimmed to the window. */
  errorTimestamps: number[];
  /**
   * The .tmxplug this copy was unpacked from. Set for user plugins and for a
   * signed update that replaced a bundled plugin.
   */
  artifact?: string;
  /** Key id that signed the artifact, when a trusted key signed it. */
  signedBy?: string;
  /** Which set of keys that key belongs to. */
  signedTier?: KeyTier;
  /** Root key that certified the signing key, for chain signatures. */
  signedRoot?: string;
  /** Set while the plugin runs in its own process. */
  sandboxed?: boolean;
}

export interface LoadedPlugins {
  list(): LoadedPlugin[];
  get(pluginId: string): LoadedPlugin | undefined;
  /** Counts a route or socket error against the plugin's error budget. */
  reportError(pluginId: string, error: unknown): Promise<void>;
}

const NONE: LoadedPlugins = {
  list: () => [],
  get: () => undefined,
  reportError: async () => {},
};

let current: LoadedPlugins = NONE;

export function setLoadedPlugins(plugins: LoadedPlugins | null): void {
  current = plugins ?? NONE;
}

/** Empty until the runtime is up. */
export function loadedPlugins(): LoadedPlugins {
  return current;
}
