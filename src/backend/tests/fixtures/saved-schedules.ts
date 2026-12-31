/** The real scheduler over rows in memory. Drive it with fake timers. */

import type {
  SavedScheduleRecord,
  SavedScheduleRepository,
} from "../../database/repositories/saved-schedule-repository.js";
import { createSavedSchedules } from "../../schedule/saved-schedules.js";

export function fakeScheduleRepository(rows: SavedScheduleRecord[] = []) {
  let id = rows.length;
  const find = (kind: string, item: string) =>
    rows.find((row) => row.kind === kind && row.item === item);
  const drop = (row?: SavedScheduleRecord) => {
    if (row) rows.splice(rows.indexOf(row), 1);
  };
  const repository: Pick<
    SavedScheduleRepository,
    "find" | "save" | "listDue" | "advance" | "delete"
  > = {
    find: async (kind, item) => {
      const row = find(kind, item);
      return row ? { ...row } : null;
    },
    save: async (kind, item, timing, nextRunAt) => {
      const row = find(kind, item);
      if (row) Object.assign(row, { timing, nextRunAt });
      else
        rows.push({ id: ++id, kind, item, timing, nextRunAt, lastRunAt: null });
    },
    listDue: async (kinds, now) =>
      rows
        .filter((row) => kinds.includes(row.kind) && row.nextRunAt <= now)
        .map((row) => ({ ...row })),
    advance: async (seen, nextRunAt, lastRunAt) => {
      const row = find(seen.kind, seen.item);
      if (row?.nextRunAt !== seen.nextRunAt || row.timing !== seen.timing)
        return false;
      if (nextRunAt) Object.assign(row, { nextRunAt, lastRunAt });
      else drop(row);
      return true;
    },
    delete: async (kind, item) => drop(find(kind, item)),
  };
  return repository as SavedScheduleRepository;
}

export function fakeSavedSchedules(rows: SavedScheduleRecord[] = []) {
  const repository = fakeScheduleRepository(rows);
  return {
    rows,
    savedSchedules: createSavedSchedules(() => repository),
  };
}
