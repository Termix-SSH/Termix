/**
 * For long loops over local data: SQLite never waits, so without a pause now
 * and then nothing else in the process gets a turn. Call it on every round.
 */
export function breather(everyMs = 25): () => Promise<void> {
  let since = performance.now();
  return async () => {
    if (performance.now() - since < everyMs) return;
    await new Promise<void>((resolve) => setImmediate(resolve));
    since = performance.now();
  };
}
