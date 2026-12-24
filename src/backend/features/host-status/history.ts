/** Online history: recording it, keeping it for a while and reading it. */

import {
  applyWindows,
  availability,
  DAY_MS,
  outages,
  type HostHistory,
} from "../../../types/host-status/history.js";
import { maintenanceWindows } from "../../hosts/maintenance.js";
import type { FeatureContext } from "../types.js";
import { StatusRecorder } from "./recorder.js";
import {
  createStatusHistoryRepository,
  type StatusHistoryRepository,
} from "./repository.js";
import { getErrorMessage } from "../../utils/error-message.js";

const DEFAULT_KEPT_DAYS = 90;
const MAX_KEPT_DAYS = 365;
const TICK_MS = 60_000;
const PRUNE_MS = 6 * 60 * 60_000;
const RESUME_DELAY_MS = 5_000;
const ALIVE_KEY = "lastAlive";
const POLLING_KEY = "polling";

/** Whose hosts to poll after a restart; null means all of the user's. */
export type PollingUsers = Record<string, number[] | null>;

export function keptDays(value: unknown): number {
  const days = Number(value);
  return Number.isInteger(days) && days >= 1
    ? Math.min(days, MAX_KEPT_DAYS)
    : DEFAULT_KEPT_DAYS;
}

export class StatusHistory {
  private readonly repository: StatusHistoryRepository;
  private readonly recorder: StatusRecorder;
  private polling: PollingUsers = {};

  constructor(private readonly ctx: FeatureContext) {
    this.repository = createStatusHistoryRepository(ctx.db);
    this.recorder = new StatusRecorder(this.repository, Date.now, (error) =>
      ctx.log.warn(`Could not save online history: ${getErrorMessage(error)}`),
    );
  }

  record(hostId: number, state: "online" | "offline" | "paused"): void {
    void this.recorder.record(hostId, state);
  }

  forget(hostId: number): void {
    this.recorder.forget(hostId);
  }

  remember(userId: string, hostIds: number[] | null): void {
    const next = hostIds ? [...hostIds].sort((a, b) => a - b) : null;
    if (
      userId in this.polling &&
      JSON.stringify(this.polling[userId]) === JSON.stringify(next)
    )
      return;
    this.polling[userId] = next;
    void this.ctx.kv.set(POLLING_KEY, this.polling).catch(() => {});
  }

  /**
   * Marks the time since the last run as not watched, then keeps the history.
   * Calls `resume` with whose hosts were polled before.
   */
  async start(resume: (users: PollingUsers) => Promise<void>): Promise<void> {
    const { ctx } = this;
    const lastAlive = Number(await ctx.kv.get(ALIVE_KEY));
    if (lastAlive > 0) await this.recorder.markOff(lastAlive);
    await this.alive();
    const saved = await ctx.kv.get(POLLING_KEY);
    if (saved && typeof saved === "object") {
      this.polling = saved as PollingUsers;
      ctx.schedule.after(RESUME_DELAY_MS, () => resume({ ...this.polling }));
    }
    ctx.schedule.every(
      TICK_MS,
      async () => {
        await this.alive();
        await this.recorder.tick();
      },
      { id: "history-tick" },
    );
    ctx.schedule.every(PRUNE_MS, () => this.prune(), { id: "history-prune" });
    ctx.schedule.after(TICK_MS, () => this.prune());
    ctx.disposables.add(async () => {
      await this.recorder.tick();
      await this.alive();
    }, "online history");
  }

  async prune(): Promise<void> {
    const days = keptDays(await this.ctx.settings.get("historyDays"));
    await this.repository.prune(Date.now() - days * DAY_MS);
  }

  async read(hostId: number, now?: number): Promise<HostHistory> {
    return (await this.readMany([hostId], now)).get(hostId)!;
  }

  async readMany(
    hostIds: number[],
    now = Date.now(),
  ): Promise<Map<number, HostHistory>> {
    const days = keptDays(await this.ctx.settings.get("historyDays"));
    const from = now - days * DAY_MS;
    const stored = await this.repository.segments(hostIds, from, now);
    const windows = await maintenanceWindows(hostIds, from, now);
    return new Map(
      [...stored].map(([hostId, found]) => {
        const segments = applyWindows(found, windows.get(hostId) ?? []);
        const percent = (span: number) =>
          availability(segments, now - span * DAY_MS, now).percent;
        return [
          hostId,
          {
            from,
            to: now,
            keptDays: days,
            segments,
            outages: outages(segments),
            percent: { "7": percent(7), "30": percent(30), "90": percent(90) },
          },
        ];
      }),
    );
  }

  private async alive(): Promise<void> {
    await this.ctx.kv.set(ALIVE_KEY, Date.now());
  }
}
