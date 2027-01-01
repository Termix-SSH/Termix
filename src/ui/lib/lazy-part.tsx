import {
  lazy,
  Suspense,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";

type Loader<P> = () => Promise<ComponentType<P>>;

export type LazyPart<P> = ((props: P) => ReactNode) & {
  preload: () => Promise<unknown>;
};

const first: Array<() => Promise<unknown>> = [];
const parts: Array<() => Promise<unknown>> = [];
let warming = false;

/**
 * A screen that loads its code the first time it is drawn, so it stays out
 * of the first page load. Once loaded it draws at once, with no fallback.
 */
export function lazyPart<P extends object>(load: Loader<P>): LazyPart<P> {
  let ready: ComponentType<P> | null = null;
  let pending: Promise<ComponentType<P>> | null = null;
  const preload = () => {
    pending ??= load().then(
      (component) => (ready = component),
      (error: unknown) => {
        pending = null;
        throw error;
      },
    );
    return pending;
  };
  const Lazy = lazy(() =>
    preload().then((component) => ({ default: component })),
  );
  function Part(props: P) {
    // Fixed per mount, so a part that finishes loading is never remounted.
    const [Ready] = useState(() => ready);
    if (Ready) return <Ready {...props} />;
    return (
      <Suspense fallback={null}>
        <Lazy {...props} />
      </Suspense>
    );
  }
  parts.push(preload);
  return Object.assign(Part, { preload });
}

/** Adds a loader to run in the same idle time as the lazy parts. */
export function warmLater(load: () => Promise<unknown>): void {
  parts.push(load);
}

/** The same, ahead of every part: for what people open most. */
export function warmFirst(load: () => Promise<unknown>): void {
  first.push(load);
}

/** Wait after the first screen before loading parts, so they never race it. */
const WARM_DELAY_MS = 3000;

/**
 * Loads every lazy part one after another while the page is idle, a little
 * after the first screen shows, so the first click on any of them draws at
 * once. The loaders given here go before them.
 */
export function warmLazyParts(
  before: Array<() => Promise<unknown>> = [],
): void {
  if (warming) return;
  warming = true;
  const connection = (
    navigator as Navigator & { connection?: { saveData?: boolean } }
  ).connection;
  if (connection?.saveData) return;
  const idle = (next: () => void) =>
    typeof window.requestIdleCallback === "function"
      ? window.requestIdleCallback(next, { timeout: 2000 })
      : window.setTimeout(next, 50);
  const loaders = [...before, ...first, ...parts];
  const step = () => {
    const preload = loaders.shift();
    if (!preload) return;
    void preload()
      .catch(() => {})
      .then(() => idle(step));
  };
  window.setTimeout(() => idle(step), WARM_DELAY_MS);
}
