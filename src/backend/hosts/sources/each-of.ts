import type { ListInput } from "./types.js";

/** Runs `work` on every item, a few at a time. The first failure ends it. */
export async function eachOf<T>(
  items: T[],
  atOnce: number,
  input: Pick<ListInput, "signal" | "onProgress">,
  work: (item: T, index: number) => Promise<void>,
): Promise<void> {
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < items.length) {
      input.signal?.throwIfAborted();
      const index = next++;
      try {
        await work(items[index], index);
      } catch (error) {
        next = items.length;
        throw error;
      }
      input.onProgress?.(++done, items.length);
    }
  };
  await Promise.all(Array.from({ length: atOnce }, worker));
}
