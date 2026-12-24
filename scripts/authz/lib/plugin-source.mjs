import fs from "node:fs";
import path from "node:path";

/**
 * Where a run gets its plugins. Flags win. Without them a run uses
 * dist/plugins when it is there, or else no plugins: everything the seed
 * needs is built into core.
 */
export function pluginSource({
  coreDir,
  local = [],
  localOne = [],
  plugins,
  exists = fs.existsSync,
}) {
  if (local.length + localOne.length > 0) return { local, localOne };
  if (plugins) return { dir: path.resolve(plugins) };
  const dist = path.join(coreDir, "dist/plugins");
  return exists(dist) ? { dir: dist } : { local, localOne };
}
