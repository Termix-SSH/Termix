/** The order and hidden buttons of a bar, as saved on a host. */
export interface ButtonLayout {
  order: string[];
  hidden: string[];
}

const stringList = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];

/** `hidden` is what a host without a saved layout hides. */
export function readButtonLayout(
  value: unknown,
  hidden: string[] = [],
): ButtonLayout {
  let parsed = value;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      parsed = null;
    }
  }
  if (!parsed || typeof parsed !== "object")
    return { order: [], hidden: [...hidden] };
  const layout = parsed as Partial<Record<keyof ButtonLayout, unknown>>;
  return { order: stringList(layout.order), hidden: stringList(layout.hidden) };
}

/**
 * Orders the available buttons by the saved layout. Buttons the layout has
 * never seen (a plugin installed later) keep their natural place at the end.
 */
export function arrangeButtons<T extends { id: string }>(
  available: T[],
  layout: ButtonLayout,
): T[] {
  const rank = new Map(layout.order.map((id, index) => [id, index]));
  return available
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const rankA = rank.get(a.item.id) ?? layout.order.length + a.index;
      const rankB = rank.get(b.item.id) ?? layout.order.length + b.index;
      return rankA - rankB;
    })
    .map(({ item }) => item);
}
