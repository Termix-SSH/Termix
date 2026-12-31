const WINDOW_MS = 60_000;

/** Lets a set number of lines a minute through and counts the rest. */
export class LineBudget {
  private start = 0;
  private count = 0;
  private dropped = 0;

  constructor(
    private readonly perMinute: number,
    private readonly onDropped: (count: number) => void,
  ) {}

  take(): boolean {
    const now = Date.now();
    if (now - this.start > WINDOW_MS) {
      const dropped = this.dropped;
      this.start = now;
      this.count = 0;
      this.dropped = 0;
      if (dropped > 0) this.onDropped(dropped);
    }
    if (++this.count <= this.perMinute) return true;
    this.dropped++;
    return false;
  }
}
