/** Byte ranges the host has confirmed: sorted, apart, end not included. */
export type Ranges = Array<[start: number, end: number]>;

export function addRange(ranges: Ranges, start: number, end: number): Ranges {
  if (end <= start) return ranges;
  const out: Ranges = [];
  let [from, to] = [start, end];
  for (const [a, b] of ranges) {
    if (b < from || a > to) out.push([a, b]);
    else [from, to] = [Math.min(a, from), Math.max(b, to)];
  }
  out.push([from, to]);
  return out.sort((x, y) => x[0] - y[0]);
}

/** Everything before this byte is there. */
export function confirmedOffset(ranges: Ranges): number {
  return ranges[0]?.[0] === 0 ? ranges[0][1] : 0;
}

export function confirmedBytes(ranges: Ranges): number {
  return ranges.reduce((sum, [start, end]) => sum + end - start, 0);
}

/** Reads saved ranges. Anything odd counts as nothing confirmed. */
export function parseRanges(json: string, size: number): Ranges {
  try {
    const value: unknown = JSON.parse(json);
    if (!Array.isArray(value)) return [];
    let last = -1;
    for (const item of value) {
      if (!Array.isArray(item) || item.length !== 2) return [];
      const [start, end] = item;
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return [];
      if (start <= last || end <= start || end > size) return [];
      last = end;
    }
    return value as Ranges;
  } catch {
    return [];
  }
}
