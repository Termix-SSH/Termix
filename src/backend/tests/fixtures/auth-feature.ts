/**
 * Starts a built-in feature that only registers auth hooks, with the
 * smallest context it needs. stop() runs what it added to its disposables.
 */

import type { PluginManifest } from "../../plugins/manifest.js";
import type { FeatureContext } from "../../features/types.js";

export async function startAuthFeature(
  manifest: PluginManifest,
  start: (ctx: FeatureContext) => void | Promise<void>,
): Promise<{ stop: () => Promise<void>; labels: string[] }> {
  const disposers: Array<() => void | Promise<void>> = [];
  const labels: string[] = [];
  const ctx = {
    id: manifest.id,
    manifest,
    disposables: {
      add: (dispose: () => void | Promise<void>, label?: string) => {
        disposers.push(dispose);
        labels.push(label ?? "");
      },
    },
  } as unknown as FeatureContext;
  await start(ctx);
  return {
    labels,
    stop: async () => {
      for (const dispose of disposers.reverse()) await dispose();
    },
  };
}
