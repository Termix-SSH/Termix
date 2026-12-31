// Requests still waiting for an answer, so a page can draw once instead of
// block by block.

let last = 0;
const waiting = new Set<number>();
const listeners = new Set<() => void>();

export function requestStarted(): number {
  waiting.add(++last);
  return last;
}

export function requestEnded(id: number | undefined): void {
  if (id !== undefined && waiting.delete(id)) {
    for (const listener of listeners) listener();
  }
}

/** A point in time for whenRequestsSettle. */
export const requestMark = () => last;

/**
 * Calls done once every request started after the mark has its answer and no
 * new one follows, or after maxMs. Returns a function that stops waiting.
 */
export function whenRequestsSettle(
  mark: number,
  done: () => void,
  { quietMs = 60, maxMs = 3000 } = {},
): () => void {
  let quiet: ReturnType<typeof setTimeout> | undefined;
  const busy = () => [...waiting].some((id) => id > mark);
  const stop = () => {
    clearTimeout(quiet);
    clearTimeout(limit);
    listeners.delete(check);
  };
  const finish = () => {
    stop();
    done();
  };
  const check = () => {
    clearTimeout(quiet);
    if (!busy()) {
      quiet = setTimeout(() => (busy() ? undefined : finish()), quietMs);
    }
  };
  const limit = setTimeout(finish, maxMs);
  listeners.add(check);
  check();
  return stop;
}
