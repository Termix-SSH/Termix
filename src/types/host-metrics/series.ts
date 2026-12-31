/** The history numbers a person can export or compare, and their buckets. */

export const HISTORY_METRICS = [
  "cpu",
  "memory",
  "swap",
  "disk",
  "net_rx",
  "net_tx",
] as const;

export type HistoryMetric = (typeof HISTORY_METRICS)[number];

export const isNetMetric = (metric: HistoryMetric) =>
  metric === "net_rx" || metric === "net_tx";

export const COMPARE_RANGES = ["1h", "6h", "24h", "7d"] as const;

export type CompareRange = (typeof COMPARE_RANGES)[number];

export const MAX_COMPARE_HOSTS = 8;

export interface CompareResult {
  /** Bucket starts, ISO time. */
  ts: string[];
  series: Array<{ hostId: number; values: Array<number | null> }>;
}

const HOUR = 3_600_000;

/** How far back each range goes and how wide its buckets are. */
export const RANGE_BUCKETS: Record<
  CompareRange,
  { spanMs: number; bucketMs: number }
> = {
  "1h": { spanMs: HOUR, bucketMs: 60_000 },
  "6h": { spanMs: 6 * HOUR, bucketMs: 2 * 60_000 },
  "24h": { spanMs: 24 * HOUR, bucketMs: 5 * 60_000 },
  "7d": { spanMs: 7 * 24 * HOUR, bucketMs: 30 * 60_000 },
};

/**
 * The average of the samples in each bucket, so hosts polled at different
 * times line up. A bucket with no sample is null.
 */
export function bucketize(
  samples: Iterable<{ at: number; value: number | null }>,
  from: number,
  bucketMs: number,
  count: number,
): Array<number | null> {
  const sum = new Float64Array(count);
  const n = new Uint32Array(count);
  for (const { at, value } of samples) {
    const i = Math.floor((at - from) / bucketMs);
    if (value === null || i < 0 || i >= count) continue;
    sum[i] += value;
    n[i] += 1;
  }
  return Array.from(n, (size, i) =>
    size ? Math.round((sum[i] / size) * 100) / 100 : null,
  );
}
