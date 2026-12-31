/** A snippet schedule and its history, as the API and the web app see them. */

export const MIN_SCHEDULE_MINUTES = 5;
export const MAX_SCHEDULES_PER_USER = 25;
export const DEFAULT_TIME_LIMIT_MINUTES = 10;
export const MAX_TIME_LIMIT_MINUTES = 12 * 60;

export type ScheduleRepeat =
  | { kind: "every"; minutes: number }
  | { kind: "hourly"; minute: number }
  | { kind: "daily"; hour: number; minute: number }
  /** Days are 0 (Sunday) to 6. */
  | { kind: "weekly"; days: number[]; hour: number; minute: number }
  | { kind: "cron"; line: string };

/** Folder and tag targets are looked up each time the schedule runs. */
export type ScheduleTarget =
  | { type: "hosts"; hostIds: number[] }
  | { type: "folder"; folder: string }
  | { type: "tag"; tag: string };

export interface ScheduleInput {
  snippetId: number;
  target: ScheduleTarget;
  repeat: ScheduleRepeat;
  /** IANA name of the person's time zone. */
  zone: string;
  inputValues: Record<string, string>;
  timeLimitMinutes: number;
  enabled: boolean;
}

export interface SnippetSchedule extends ScheduleInput {
  id: number;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastState: "ok" | "failed" | null;
  lastError: string | null;
  /** The owner changed the snippet after this schedule pinned it. */
  newerVersion: boolean;
}

export interface SnippetVersion {
  id: number;
  content: string;
  description: string | null;
  changedBy: string;
  changedAt: string;
}
