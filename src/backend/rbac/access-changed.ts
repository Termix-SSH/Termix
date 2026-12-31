/**
 * Says when somebody may have lost access to a host, so what they have open
 * there can end. Extra calls are fine: whoever listens checks for itself.
 */

const listeners = new Set<() => void>();

export function onAccessChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function accessChanged(): void {
  for (const listener of listeners) listener();
}
