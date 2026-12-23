/** Keeps the sources with Keep in sync on up to date, one at a time. */

import { createCurrentHostSourceRepository } from "../../database/repositories/factory.js";
import type { HostSourceRecord } from "../../database/repositories/host-source-repository.js";
import { getErrorMessage } from "../../utils/error-message.js";
import { sshLogger } from "../../logging/logger.js";
import { sourceType } from "./registry.js";
import { syncSource } from "./run.js";

const TICK_MS = 60_000;

export const MIN_INTERVAL_MINUTES = 5;
export const DEFAULT_INTERVAL_MINUTES = 60;
export const MAX_INTERVAL_MINUTES = 7 * 24 * 60;

export function isDue(
  source: Pick<HostSourceRecord, "lastSyncAt" | "intervalMinutes">,
  now = Date.now(),
): boolean {
  const last = source.lastSyncAt ? Date.parse(source.lastSyncAt) : NaN;
  if (!Number.isFinite(last)) return true;
  const minutes = Math.max(MIN_INTERVAL_MINUTES, source.intervalMinutes);
  return now - last >= minutes * 60_000;
}

let busy = false;

export async function runDueSources(now = Date.now()): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    const { isLinkedDesktop } = await import("../../plugins/manage.js");
    // A linked desktop gets its hosts from the server, which syncs them.
    if (await isLinkedDesktop()) return;
    const sources = await createCurrentHostSourceRepository().listScheduled();
    for (const source of sources) {
      if (!sourceType(source.type) || !isDue(source, now)) continue;
      // The reason is saved on the source.
      await syncSource(source).catch(() => undefined);
    }
  } catch (error) {
    sshLogger.warn("Host sources could not be checked", {
      operation: "host_source_schedule",
      error: getErrorMessage(error),
    });
  } finally {
    busy = false;
  }
}

let timer: ReturnType<typeof setInterval> | null = null;

export function startHostSourceSchedule(): void {
  if (timer) return;
  timer = setInterval(() => void runDueSources(), TICK_MS);
  timer.unref();
}
