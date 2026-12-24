/** The top of a live chart: the first round value with room above the data. */

export function liveDomain(values: Array<number | null>): [number, number] {
  const top = Math.max(
    0,
    ...values.filter((value): value is number => value != null),
  );
  return [0, TOPS.find((value) => value >= top * 1.2) ?? 100];
}

/** Chart tops that split into round ticks (the chart draws five). */
export const TOPS = [4, 8, 12, 20, 40, 60, 80, 100];
