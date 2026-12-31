export interface HealthCheck {
  id: string;
  name: string;
  type: "tcp" | "http" | "script" | "disk";
  /** disk: the path whose filesystem is checked. */
  target: string;
  port?: number;
  path?: string;
  /** script: the command the host runs. */
  command?: string;
  /**
   * script: status passes on exit code 0, number reads the last number it
   * prints and compares it with warn and crit, text shows what it prints.
   * disk: whether space or inodes are compared with warn and crit, in percent.
   */
  kind?: "status" | "number" | "text" | "space" | "inodes";
  unit?: string;
  warn?: number | null;
  crit?: number | null;
  /** number: a value under the limits is the bad side (free space). */
  below?: boolean;
  /** Show the latest result in the dashboard's host row and badge. */
  dashboard?: boolean;
}

export interface HealthResult {
  checkId: string;
  ok: boolean;
  latencyMs: number | null;
  detail: string;
  /** script number: the value read from the output. */
  value?: number | null;
  level?: HealthLevel;
}

/** Stores results, emits the health check event and reports flips. */
export type HealthRecorder = (
  userId: string,
  hostId: number,
  checks: HealthCheck[],
  results: HealthResult[],
) => Promise<void>;

export type HealthLevel = "ok" | "warn" | "crit";
