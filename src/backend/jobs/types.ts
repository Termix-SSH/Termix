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
  state: JobState;
  startedAt: string;
  endedAt: string | null;
  can: { stop: boolean; retry: boolean; cleanup: boolean };
  link: JobLink | null;
  /** A failed or stopped job stays in the bar until its owner opens it. */
  seen: boolean;
}

export interface StartJobInput {
  ownerId: string;
  kind: string;
  title: JobText;
  /** Feature that runs it, written to the history row. */
  featureId: string;
  hostIds?: number[];
  link?: JobLink;
  state?: "waiting" | "running";
  /** Saves one row at start and one update at the end. */
  persist?: boolean;
  /** Reuse an id the feature already hands out, like a transfer id. */
  id?: string;
  stop?: () => void | Promise<void>;
  /** True when the work started again. */
  retry?: () => boolean | Promise<boolean>;
  /** Removes what a stopped job left behind. True when all of it went. */
  cleanup?: () => Promise<boolean>;
}

export interface JobUpdate {
  percent?: number | null;
  progress?: JobProgress | null;
  etaSeconds?: number | null;
  detail?: JobText | null;
  state?: "waiting" | "running" | "needs_answer";
  /** The feature can retry now (for example after a failure). */
  canRetry?: boolean;
}

export interface JobEndOptions {
  canRetry?: boolean;
  canCleanup?: boolean;
}

export interface JobHandle {
  readonly id: string;
  update(patch: JobUpdate): void;
  done(detail?: JobText | null): void;
  fail(detail?: JobText | null, options?: JobEndOptions): void;
  stopped(detail?: JobText | null, options?: JobEndOptions): void;
}
