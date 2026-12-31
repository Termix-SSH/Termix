/**
 * Maintenance windows: a host, or a folder, is muted for everyone for a while.
 * A window only covers hosts its maker may still edit.
 */

import type {
  MaintenanceWindow,
  MutedHost,
  WeeklyWindow,
} from "../../../types/alerts/types.js";
import type { HostPlacement } from "../../database/repositories/host-resolution-repository.js";
import type { MaintenanceRow, TimedRepository } from "./timed-repository.js";
import { windowOccurrences } from "./windows.js";

type MaintenanceHost = Pick<HostPlacement, "id" | "folder">;
type EditCheck = (hostId: number) => boolean;

/** What core is asked about hosts and people. */
export interface MaintenanceDeps {
  repository: TimedRepository;
  hosts: (hostIds: number[]) => Promise<MaintenanceHost[]>;
  editableBy: (userId: string) => Promise<EditCheck>;
  usernames: (userIds: string[]) => Promise<Map<string, string>>;
}

function repeatOf(row: MaintenanceRow): WeeklyWindow | null {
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
function windowIntervals(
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
function activeUntil(row: MaintenanceRow, now: number): number | null {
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

  /** Which windows cover a host. Asks once for each person who made one. */
  function coverage(rows: MaintenanceRow[]) {
    const editors = new Map<string, Promise<EditCheck>>();
    return async (host: MaintenanceHost): Promise<MaintenanceRow[]> => {
      const found: MaintenanceRow[] = [];
      for (const row of rows) {
        const here =
          row.hostId != null
            ? Number(row.hostId) === host.id
            : !!row.folder && folderCovers(row.folder, host.folder);
        if (!here) continue;
        let mayEdit = editors.get(row.userId);
        if (!mayEdit) {
          mayEdit = deps.editableBy(row.userId);
          editors.set(row.userId, mayEdit);
        }
        if ((await mayEdit)(host.id)) found.push(row);
      }
      return found;
    };
  }

  async function windowsFor(
    hostIds: number[],
  ): Promise<Map<number, MaintenanceRow[]>> {
    const found = new Map<number, MaintenanceRow[]>();
    const rows = await repository.listMaintenance();
    if (!rows.length) return found;
    const covering = coverage(rows);
    for (const host of await deps.hosts(hostIds)) {
      found.set(host.id, await covering(host));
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
      const windows = (await windowsFor([hostId])).get(hostId) ?? [];
      for (const row of windows) {
        const until = activeUntil(row, now);
        if (until !== null && (!longest || until > longest.until)) {
          longest = { row, until };
        }
      }
      return longest;
    },

    /** For the uptime history, which leaves these times out. */
    async intervals(
      hostIds: number[],
      from: number,
      to: number,
    ): Promise<Map<number, { from: number; to: number }[]>> {
      // One window usually covers many hosts, so work out its times once.
      const known = new Map<MaintenanceRow, { from: number; to: number }[]>();
      const times = (row: MaintenanceRow) => {
        let found = known.get(row);
        if (!found) known.set(row, (found = windowIntervals(row, from, to)));
        return found;
      };
      return new Map(
        [...(await windowsFor(hostIds))].map(([hostId, rows]) => [
          hostId,
          rows.flatMap(times),
        ]),
      );
    },

    async view(
      rows: MaintenanceRow[],
      now: number,
    ): Promise<Omit<MaintenanceWindow, "canRemove">[]> {
      const names = await deps.usernames(rows.map((row) => row.userId));
      return rows.map((row) => {
        const until = activeUntil(row, now);
        return {
          id: Number(row.id),
          hostId: row.hostId == null ? null : Number(row.hostId),
          folder: row.folder,
          reason: row.reason,
          startsAt: row.startsAt,
          endsAt: row.endsAt,
          repeat: repeatOf(row),
          createdBy: names.get(row.userId) ?? row.userId,
          createdAt: row.createdAt,
          active: until !== null,
          until: until === null ? null : new Date(until).toISOString(),
        };
      });
    },

    /** Which of these hosts are muted right now, and by whom. */
    async mutedHosts(hostIds: number[], now: number): Promise<MutedHost[]> {
      const rows = (await repository.listMaintenance()).filter(
        (row) => activeUntil(row, now) !== null,
      );
      if (!rows.length) return [];
      const covering = coverage(rows);
      const names = await deps.usernames(rows.map((row) => row.userId));
      const muted: MutedHost[] = [];
      for (const host of await deps.hosts(hostIds)) {
        let best: MutedHost | null = null;
        for (const row of await covering(host)) {
          const until = new Date(activeUntil(row, now)!).toISOString();
          if (best && best.until >= until) continue;
          best = {
            hostId: host.id,
            windowId: Number(row.id),
            until,
            by: names.get(row.userId) ?? row.userId,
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
