import type { JobLink, JobProgress, JobText } from "../../types/jobs/types.js";

export type {
  JobLink,
  JobProgress,
  JobState,
  JobText,
  PublicJob,
} from "../../types/jobs/types.js";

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
  setPaused?: (paused: boolean) => boolean;
  /** Bytes per second, 0 for no limit, null for the owner's default. */
  setSpeedLimit?: (limit: number | null) => void;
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
  canPause?: boolean;
  canLimitSpeed?: boolean;
  bytesPerSecond?: number;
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
