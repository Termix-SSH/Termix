/** Limits how much runs at once. Extra callers wait in line. */
export class ConcurrentLimiter {
  private active = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(
    private maxConcurrent: number,
    /** Callers over this many waiting are refused. */
    private readonly maxQueued = Number.POSITIVE_INFINITY,
  ) {
    checkLimit(maxConcurrent);
  }

  get activeCount(): number {
    return this.active;
  }

  get pendingCount(): number {
    return this.waiters.length;
  }

  get limit(): number {
    return this.maxConcurrent;
  }

  /**
   * Raising it starts waiting callers at once. Lowering it never stops what
   * already runs.
   */
  setLimit(maxConcurrent: number): void {
    checkLimit(maxConcurrent);
    this.maxConcurrent = maxConcurrent;
    this.startWaiting();
  }

  /** Waits for a slot. The answer gives it back, and works once. */
  async acquire(): Promise<() => void> {
    if (this.active < this.maxConcurrent) {
      this.active += 1;
    } else {
      if (this.waiters.length >= this.maxQueued) {
        throw new Error("The waiting line is full");
      }
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active -= 1;
      this.startWaiting();
    };
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    const release = await this.acquire();
    try {
      return await fn();
    } finally {
      release();
    }
  }

  /** The slot is taken here, so nobody can jump the line before it runs. */
  private startWaiting(): void {
    while (this.active < this.maxConcurrent && this.waiters.length > 0) {
      this.active += 1;
      this.waiters.shift()!();
    }
  }
}

function checkLimit(maxConcurrent: number): void {
  if (maxConcurrent < 1) throw new Error("maxConcurrent must be >= 1");
}

/** Like Promise.all over items, at most `limit` at a time, in their order. */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      out[index] = await run(items[index]);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return out;
}

const running = new Map<string, Promise<unknown>>();

/** Runs jobs with the same key one after another. */
export function oneAtATime<T>(key: string, job: () => Promise<T>): Promise<T> {
  const before = running.get(key) ?? Promise.resolve();
  const next = before.catch(() => undefined).then(job);
  running.set(key, next);
  void next
    .catch(() => undefined)
    .finally(() => {
      if (running.get(key) === next) running.delete(key);
    });
  return next;
}
