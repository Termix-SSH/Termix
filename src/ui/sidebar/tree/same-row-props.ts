/**
 * Rows skip a redraw when only their callbacks are new. The tree passes
 * callbacks that read its handlers through a ref, so none of them go stale.
 */
export function sameRowProps(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): boolean {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const key of keys) {
    const a = before[key];
    const b = after[key];
    if (typeof a === "function" && typeof b === "function") continue;
    if (!Object.is(a, b)) return false;
  }
  return true;
}
