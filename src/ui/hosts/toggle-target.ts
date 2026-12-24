export function toggleTarget<T>(previous: Set<T>, id: T) {
  const next = new Set(previous);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}
