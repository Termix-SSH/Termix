import fs from "node:fs";
import path from "node:path";

/** Plugins the seed needs running (pending, setup and expired sessions). */
export const HARNESS = ["login-security"];

/**
 * Where a run gets its plugins. Flags win. Without them a run uses
 * dist/plugins when the seed plugins are there, or else builds them from
 * source first like CI does, so a plain `npm run test:authz` (the release
 * gate) works on its own.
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
  if (HARNESS.every((id) => exists(path.join(dist, id)))) return { dir: dist };
  return { seed: path.join(coreDir, "node_modules/.cache/authz-seed") };
}
