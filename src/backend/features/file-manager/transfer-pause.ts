/** Each in-flight SFTP reader waits at its next chunk boundary. */
export class TransferPause {
  private release: (() => void) | null = null;
  readers = 0;
  waiting: Promise<void> | null = null;

  set(paused: boolean) {
    if (paused && !this.waiting) {
      this.waiting = new Promise((resolve) => {
        this.release = resolve;
      });
    } else if (!paused) {
      this.release?.();
      this.release = null;
      this.waiting = null;
    }
  }
}
