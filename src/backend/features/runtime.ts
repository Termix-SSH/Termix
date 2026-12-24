/**
 * Starts and stops built-in features. The loader calls these for entries
 * whose source is "builtin"; everything else about them (rows, grants,
 * permissions, routes) goes through the same code as plugins.
 */

import { resolveDatabaseDialect } from "../database/db/dialect.js";
import { migrationsFromSource } from "../plugins/migrations.js";
import { migrateFromSource } from "../plugins/data.js";
import {
  createPluginHandle,
  disposePluginHandle,
  type PluginHandle,
} from "../plugins/ctx.js";
import type { PluginManifest } from "../plugins/manifest.js";
import { createFeatureContext } from "./context.js";
import { getBuiltInFeature } from "./list.js";

/** Runs the feature's migrations, then its start. Throws when either fails. */
export async function startBuiltInFeature(
  manifest: PluginManifest,
): Promise<PluginHandle> {
  const feature = getBuiltInFeature(manifest.id);
  if (!feature) throw new Error(`No built-in feature "${manifest.id}"`);

  const dialect = resolveDatabaseDialect();
  const applied = await migrateFromSource(
    manifest.id,
    migrationsFromSource(feature.migrations?.[dialect] ?? []),
    { dialect },
  );
  if (applied.length > 0 || manifest.contributes?.settings?.admin?.length) {
    const { runPluginDataMoves } =
      await import("../upgrade/plugin-data-moves.js");
    await runPluginDataMoves(manifest.id);
  }

  const module = await feature.load();
  const handle = createPluginHandle(manifest.id, {
    activate: () => undefined,
    deactivate: module.stop ? () => module.stop!() : undefined,
  });
  try {
    await module.start(createFeatureContext(manifest, handle));
  } catch (error) {
    await disposePluginHandle(handle, manifest.id, { runDeactivate: false });
    throw error;
  }
  return handle;
}
