/** Installing updates, restarting and shutting down hosts. */

export type UpdateManager =
  "apt" | "dnf" | "yum" | "zypper" | "pacman" | "apk" | "pkg" | "windows";

export interface UpdatePackage {
  name: string;
  /** Null for a package the update brings in new. */
  from: string | null;
  to: string;
}

export type UpkeepAction = "updates" | "restart" | "shutdown";

/** Why it did not work. The page has a text for each. */
export type UpkeepProblem =
  /** sudo asks for a password and none is known. */
  | "password"
  | "wrong_password"
  /** The login may not do this on the host. */
  | "not_allowed"
  /** Not a system this works on. */
  | "unsupported"
  /** The system is updated as one image. */
  | "image"
  /** The host did not answer. */
  | "unreachable"
  /** Another update or restart runs there. */
  | "busy"
  | "not_started"
  /** The host restarted or cleaned up while it was installing. */
  | "cut_off"
  /** The host could not be reached again. The update may have gone on. */
  | "lost"
  /** It was told to restart and still runs. */
  | "not_restarted"
  | "not_back"
  | "still_on"
  /** Termix stopped before it got to this host. */
  | "termix_restarted"
  /** `error` has the host's own words. */
  | "failed";

export interface UpkeepCheck {
  hostId: number;
  /** The check takes longer than one request. Ask again. */
  pending?: boolean;
  problem: UpkeepProblem | null;
  /** The host's own words for the problem. */
  error: string | null;
  warning: string | null;
  manager: UpdateManager | null;
  packages: UpdatePackage[];
  /** Null when this host can't pick out its security updates. */
  security: UpdatePackage[] | null;
  /** Updates the package manager leaves out on its own. */
  held: number;
  kernel: boolean;
  /** Termix seems to run on this host. */
  self: boolean;
}

export type UpkeepHostState =
  | "waiting"
  | "running"
  /** The connection dropped, or the host is on its way back. */
  | "reconnecting"
  | "ok"
  | "failed"
  | "skipped";

export interface UpkeepHostRun {
  hostId: number;
  hostName: string;
  state: UpkeepHostState;
  problem: UpkeepProblem | null;
  error: string | null;
  warning: string | null;
  output: string;
  durationMs: number | null;
  /** After an update: whether the host wants a restart. Null when unknown. */
  rebootNeeded: boolean | null;
}

export interface UpkeepRun {
  id: string;
  jobId: string;
  action: UpkeepAction;
  securityOnly: boolean;
  startedAt: string;
  endedAt: string | null;
  state: "running" | "done" | "stopped";
  hosts: UpkeepHostRun[];
}
