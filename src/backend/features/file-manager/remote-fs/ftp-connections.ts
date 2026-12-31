import type { Client as FtpClient } from "basic-ftp";

/** Connections for file data, next to the one that lists and renames. */
const MAX_EXTRA = 2;
const KEEP_IDLE_MS = 30_000;

/**
 * The connections of one FTP session. FTP does one thing at a time per
 * connection, so files get their own and a long copy never holds up a listing.
 * A server that allows only one gets everything over that one, in turn.
 */
export class FtpConnections {
  private tail: Promise<unknown> = Promise.resolve();
  private readonly idle = new Map<FtpClient, NodeJS.Timeout>();
  private readonly busy = new Set<FtpClient>();
  private readonly waiting: Array<() => void> = [];
  private slots = MAX_EXTRA;
  private ended = false;
  /** SIZE found a file here before, so its "no" means there is none. */
  sizeWorks = false;

  constructor(
    private main: FtpClient,
    private readonly connect: () => Promise<FtpClient>,
  ) {}

  get closed(): boolean {
    return this.ended;
  }

  close(): void {
    this.ended = true;
    for (const [client, timer] of this.idle) {
      clearTimeout(timer);
      client.close();
    }
    this.idle.clear();
    for (const client of this.busy) client.close();
    this.main.close();
  }

  /** A short job on the main connection, after the ones before it. */
  call<T>(work: (client: FtpClient) => Promise<T>): Promise<T> {
    const next = this.tail.then(async () => {
      // Servers hang up on a connection that was quiet for some minutes.
      if (this.main.closed && !this.ended) {
        try {
          this.main = await this.connect();
        } catch (error) {
          this.ended = true;
          throw error;
        }
      }
      return work(this.main);
    });
    this.tail = next.catch(() => {});
    return next;
  }

  /** Moves file data. The connection is only used again after a clean end. */
  async transfer<T>(work: (client: FtpClient) => Promise<T>): Promise<T> {
    if (this.slots > 0) this.slots--;
    else await new Promise<void>((go) => this.waiting.push(go));
    try {
      const extra = await this.extra();
      if (!extra) {
        return await this.call(async (main) => {
          try {
            return await work(main);
          } catch (error) {
            // Half a transfer may still be on it. The next call dials again.
            main.close();
            throw error;
          }
        });
      }
      this.busy.add(extra);
      try {
        const result = await work(extra);
        this.keep(extra);
        return result;
      } catch (error) {
        extra.close();
        throw error;
      } finally {
        this.busy.delete(extra);
      }
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.slots++;
    }
  }

  private async extra(): Promise<FtpClient | null> {
    for (const [client, timer] of this.idle) {
      clearTimeout(timer);
      this.idle.delete(client);
      if (!client.closed) return client;
    }
    try {
      const client = await this.connect();
      if (this.ended) client.close();
      return client;
    } catch {
      // Many servers allow one connection per login.
      return null;
    }
  }

  private keep(client: FtpClient): void {
    if (this.ended || client.closed) return client.close();
    const timer = setTimeout(() => {
      this.idle.delete(client);
      client.close();
    }, KEEP_IDLE_MS);
    timer.unref();
    this.idle.set(client, timer);
  }
}
