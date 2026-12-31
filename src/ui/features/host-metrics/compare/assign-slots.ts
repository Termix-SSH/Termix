/**
 * Gives each picked host a color it keeps while others come and go: the
 * lowest one not in use.
 */

export function assignSlots(
  picked: number[],
  previous: ReadonlyMap<number, number>,
): Map<number, number> {
  const next = new Map<number, number>();
  for (const id of picked) {
    const slot = previous.get(id);
    if (slot !== undefined) next.set(id, slot);
  }
  const used = new Set(next.values());
  for (const id of picked) {
    if (next.has(id)) continue;
    let slot = 0;
    while (used.has(slot)) slot++;
    used.add(slot);
    next.set(id, slot);
  }
  return next;
}
