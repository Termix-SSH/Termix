/** Who hears about a change of a value that lives outside React. */
export interface Listeners<A extends unknown[] = []> {
  /** Fits useSyncExternalStore. Returns the way out. */
  subscribe: (listener: (...args: A) => void) => () => void;
  emit: (...args: A) => void;
  size: () => number;
  /** For tests. */
  clear: () => void;
}

export function createListeners<A extends unknown[] = []>(): Listeners<A> {
  const all = new Set<(...args: A) => void>();
  return {
    subscribe(listener) {
      all.add(listener);
      return () => {
        all.delete(listener);
      };
    },
    // A copy, since a listener may leave while it is being told.
    emit(...args) {
      for (const listener of [...all]) listener(...args);
    },
    size: () => all.size,
    clear: () => all.clear(),
  };
}
