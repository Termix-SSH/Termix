/**
 * Makes a plugin process the kernel's first pick when the container runs out
 * of memory, so a spike ends one plugin, which restarts, instead of core and
 * the whole server with it. Raising the score needs no privilege.
 */
import fs from "node:fs";

export const PLUGIN_OOM_SCORE_ADJ = 500;

export function preferOomKill(
  pid: number | undefined,
  write: (file: string, value: string) => void = (file, value) =>
    fs.writeFileSync(file, value),
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (platform !== "linux" || !pid) return false;
  try {
    write(`/proc/${pid}/oom_score_adj`, String(PLUGIN_OOM_SCORE_ADJ));
    return true;
  } catch {
    return false;
  }
}
