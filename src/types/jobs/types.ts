/**
 * A job is work someone started that can take more than 2 seconds and goes
 * on when they leave the screen: a file copy, an image pull, a declared
 * action. Loading, connecting and things that stay on are not jobs.
 */

export type JobState =
  "waiting" | "running" | "needs_answer" | "done" | "failed" | "stopped";

/** A translation key and plain values for it. Never commands or raw errors. */
export interface JobText {
  key: string;
  params?: Record<string, string | number>;
}

/** Where the job came from, opened from the bar. */
export interface JobLink {
  tabType: string;
  hostId?: number;
  /** Runs this app action with `data` instead of opening the tab. */
  action?: string;
  data?: Record<string, unknown>;
}

export interface JobProgress {
  done: number;
  total: number;
  unit: "bytes" | "items";
}

/** What the browser gets. */
export interface PublicJob {
  id: string;
  kind: string;
  title: JobText;
  detail: JobText | null;
  hostIds: number[];
  percent: number | null;
  progress: JobProgress | null;
  etaSeconds: number | null;
  bytesPerSecond?: number;
  paused?: boolean;
  /** Bytes per second, 0 for no limit, null for the owner's default. Missing when it can't be set. */
  speedLimit?: number | null;
  state: JobState;
  startedAt: string;
  endedAt: string | null;
  can: {
    pause?: boolean;
    resume?: boolean;
    stop: boolean;
    retry: boolean;
    cleanup: boolean;
  };
  link: JobLink | null;
  /** A failed or stopped job stays in the bar until its owner opens it. */
  seen: boolean;
}
