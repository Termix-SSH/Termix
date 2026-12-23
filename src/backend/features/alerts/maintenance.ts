/**
 * Maintenance windows: a host, or a folder, is muted for everyone for a while.
 * A window only covers hosts its maker may still edit.
 */

import type {
  MaintenanceWindow,
  MutedHost,
  WeeklyWindow,
} from "../../../types/alerts/types.js";
import type { MaintenanceRow, TimedRepository } from "./timed-repository.js";
import { windowOccurrences } from "./windows.js";

export interface MaintenanceHost {
  id: number;
  ownerId: string;
  folder: string | null;
}

/** What core is asked about hosts and people. */
export interface MaintenanceDeps {
  repository: TimedRepository;
  host: (hostId: number) => Promise<MaintenanceHost | null>;
  canEdit: (userId: string, hostId: number) => Promise<boolean>;
  username: (userId: string) => Promise<string>;
}

export function repeatOf(row: MaintenanceRow): WeeklyWindow | null {
  if (!row.days || !row.fromTime || !row.toTime || !row.zone) return null;
  let days: number[] = [];
  try {
    days = (JSON.parse(row.days) as unknown[]).map(Number);
  } catch {
    return null;
  }
  return { days, from: row.fromTime, to: row.toTime, zone: row.zone };
}

/** Each stretch the window is on that overlaps [from, to), in epoch ms. */
export function windowIntervals(
  row: MaintenanceRow,
  from: number,
  to: number,
): { from: number; to: number }[] {
  if (row.startsAt && row.endsAt) {
    const start = Date.parse(row.startsAt);
    const end = Date.parse(row.endsAt);
    return end > from && start < to && end > start
      ? [{ from: start, to: end }]
      : [];
  }
  const repeat = repeatOf(row);
  return repeat ? windowOccurrences(repeat, from, to) : [];
}

/** When the current mute ends, or null when the window is off right now. */
export function activeUntil(row: MaintenanceRow, now: number): number | null {
  const ends = windowIntervals(row, now, now + 1).map((entry) => entry.to);
  return ends.length ? Math.max(...ends) : null;
}

export function folderCovers(folder: string, hostFolder: string | null) {
  return (
    !!hostFolder &&
    (hostFolder === folder || hostFolder.startsWith(`${folder} / `))
  );
}

export function createMaintenance(deps: MaintenanceDeps) {
  const { repository } = deps;

  async function covers(
    row: MaintenanceRow,
    host: MaintenanceHost,
  ): Promise<boolean> {
    if (row.hostId != null) {
      if (Number(row.hostId) !== host.id) return false;
    } else if (!row.folder || !folderCovers(row.folder, host.folder)) {
      return false;
    }
    return deps.canEdit(row.userId, host.id);
  }

  async function windowsFor(hostId: number): Promise<MaintenanceRow[]> {
    const rows = await repository.listMaintenance();
    if (!rows.length) return [];
    const host = await deps.host(hostId);
    if (!host) return [];
    const found: MaintenanceRow[] = [];
    for (const row of rows) {
      if (await covers(row, host)) found.push(row);
    }
    return found;
  }

  return {
    /** The window muting a host now, the one that lasts longest. */
    async mutedBy(
      hostId: number,
      now: number,
    ): Promise<{ row: MaintenanceRow; until: number } | null> {
      let longest: { row: MaintenanceRow; until: number } | null = null;
      for (const row of await windowsFor(hostId)) {
        const until = activeUntil(row, now);
        if (until !== null && (!longest || until > longest.until)) {
          longest = { row, until };
        }
      }
      return longest;
    },

    /** For the uptime history, which leaves these times out. */
    async intervals(
      hostId: number,
      from: number,
      to: number,
    ): Promise<{ from: number; to: number }[]> {
      return (await windowsFor(hostId)).flatMap((row) =>
        windowIntervals(row, from, to),
      );
    },

    async view(
      row: MaintenanceRow,
      now: number,
    ): Promise<Omit<MaintenanceWindow, "canRemove">> {
      const until = activeUntil(row, now);
      return {
        id: Number(row.id),
        hostId: row.hostId == null ? null : Number(row.hostId),
        folder: row.folder,
        reason: row.reason,
        startsAt: row.startsAt,
        endsAt: row.endsAt,
        repeat: repeatOf(row),
        createdBy: await deps.username(row.userId),
        createdAt: row.createdAt,
        active: until !== null,
        until: until === null ? null : new Date(until).toISOString(),
      };
    },

    /** Which of these hosts are muted right now, and by whom. */
    async mutedHosts(hostIds: number[], now: number): Promise<MutedHost[]> {
      const rows = (await repository.listMaintenance()).filter(
        (row) => activeUntil(row, now) !== null,
      );
      if (!rows.length) return [];
      const muted: MutedHost[] = [];
      for (const hostId of hostIds) {
        const host = await deps.host(hostId);
        if (!host) continue;
        let best: MutedHost | null = null;
        for (const row of rows) {
          if (!(await covers(row, host))) continue;
          const until = new Date(activeUntil(row, now)!).toISOString();
          if (best && best.until >= until) continue;
          best = {
            hostId,
            windowId: Number(row.id),
            until,
            by: await deps.username(row.userId),
            reason: row.reason,
          };
        }
        if (best) muted.push(best);
      }
      return muted;
    },
  };
}

export type Maintenance = ReturnType<typeof createMaintenance>;
