/** Waits, or ends early when the signal is aborted. Never rejects. */
export function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done);
  });
}

/** The wait before trying again: doubles with each try (from 0) up to maxMs. */
export function retryDelay(
  tries: number,
  firstMs: number,
  maxMs: number,
): number {
  return Math.min(firstMs * 2 ** Math.max(tries, 0), maxMs);
}
