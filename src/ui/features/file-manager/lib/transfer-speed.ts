import { baseApiForSession } from "../api/client";

/** One transfer's place in the speed limiter, named by an id every request carries. */
export class TransferSpeed {
  readonly id = `t${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12).padEnd(10, "0")}`;
  private limit: number | null = null;

  constructor(private readonly sessionId: string) {}

  /** Bytes per second, 0 for no limit, null for the default. */
  async set(limit: number | null): Promise<void> {
    await baseApiForSession(this.sessionId).post("/speed", {
      transfer: this.id,
      limit,
    });
    this.limit = limit;
  }

  /** A server that restarted forgot it. */
  async tellAgain(): Promise<void> {
    if (this.limit !== null) await this.set(this.limit);
  }
}
