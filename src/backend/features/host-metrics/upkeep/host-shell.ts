/** Runs scripts on a host as the acting user, and says why one was refused. */
import {
  detectHostPlatform,
  execCommand,
  execPowerShell,
  type ExecResult,
  type HostPlatform,
} from "../../../hosts/commands.js";
import {
  posixRootScript,
  posixScript,
  scriptError,
  SUDO_REFUSED_RE,
  SUDO_WRONG_RE,
} from "../../../hosts/scripts/index.js";
import type { UpkeepProblem } from "../../../../types/host-metrics/upkeep.js";
import type { FeatureContext } from "../../types.js";
import { sudoPasswordOf, type MetricsHost } from "../helpers.js";

/** Its own pool, so a dead connection can go without touching the metrics. */
const CONNECTION = {
  pool: "upkeep",
  purpose: "metrics",
  overrides: { readyTimeout: 20_000 },
} as const;

/** A shared host whose owner keeps the login to themselves. */
export const NO_LOGIN =
  "You have no login for this host. Add your own, or ask the owner to share theirs";

export class UpkeepError extends Error {
  constructor(
    readonly problem: UpkeepProblem,
    readonly said: string | null = null,
  ) {
    super(said ?? problem);
    this.name = "UpkeepError";
  }
}

/** A login with no password saved says so, not that the host is gone. */
function signInProblem(error: unknown): never {
  const { code, message } = error as { code?: unknown; message?: string };
  if (code === "missing-secret") throw new UpkeepError("failed", message);
  throw error;
}

interface RunOptions {
  /** As root, with this password when sudo wants one. */
  root?: boolean;
  password?: string;
  timeoutMs: number;
}

export interface HostShell {
  platform(host: MetricsHost): Promise<HostPlatform>;
  posix(
    host: MetricsHost,
    script: string,
    options: RunOptions,
  ): Promise<ExecResult>;
  powerShell(
    host: MetricsHost,
    script: string,
    timeoutMs: number,
  ): Promise<ExecResult>;
  /** Forgets the connections to a host, for one that stopped answering. */
  drop(hostId: number): void;
}

export function createHostShell(
  ssh: Pick<FeatureContext["ssh"], "withConnection" | "dropPooled">,
): HostShell {
  return {
    platform: (host) =>
      ssh
        .withConnection(host, CONNECTION, (client) =>
          detectHostPlatform(client),
        )
        .catch(signInProblem),
    posix: (host, script, { root, password, timeoutMs }) => {
      const { command, stdin } = root
        ? posixRootScript(script, password || sudoPasswordOf(host))
        : posixScript(script);
      return ssh
        .withConnection(host, CONNECTION, (client) =>
          execCommand(client, command, timeoutMs, stdin),
        )
        .catch(signInProblem);
    },
    powerShell: (host, script, timeoutMs) =>
      ssh
        .withConnection(host, CONNECTION, (client) =>
          execPowerShell(client, script, timeoutMs),
        )
        .catch(signInProblem),
    drop: (hostId) => ssh.dropPooled(CONNECTION.pool, hostId),
  };
}

const NO_SUDO_RE = /sudo(-rs)?: (command )?not found|not found.*sudo/i;
const NOT_ALLOWED_RE =
  /not in the sudoers|is not allowed to|may not run sudo|I'm sorry/i;

/** Throws when a script failed, with the reason as a code when it is known. */
export function assertRan(
  result: ExecResult,
  { password }: { password: boolean },
): void {
  if (result.code === 0) return;
  const said = scriptError(result.stdout);
  if (said) throw new UpkeepError("failed", said);
  const { stderr } = result;
  if (NOT_ALLOWED_RE.test(stderr) || NO_SUDO_RE.test(stderr)) {
    throw new UpkeepError("not_allowed");
  }
  if (SUDO_WRONG_RE.test(stderr)) {
    throw new UpkeepError(password ? "wrong_password" : "password");
  }
  if (SUDO_REFUSED_RE.test(stderr)) throw new UpkeepError("password");
  const last = `${stderr}\n${result.stdout}`
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("@@"));
  throw new UpkeepError("failed", last[0]?.slice(0, 300) ?? null);
}
