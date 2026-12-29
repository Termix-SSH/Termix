/** Looks up what an update would change on a host. */
import { readFile } from "node:fs/promises";
import { hostname } from "node:os";
import type { UpkeepCheck } from "../../../../types/host-metrics/upkeep.js";
import { getErrorMessage } from "../../../utils/error-message.js";
import type { MetricsHost } from "../helpers.js";
import { assertRan, UpkeepError, type HostShell } from "./host-shell.js";
import { isKernel, parseCheck } from "./parse.js";
import { checkScript } from "./posix.js";
import { parseWindowsCheck, windowsCheckScript } from "./windows.js";

/** Slow mirrors take minutes, and Windows searches for as long. */
const CHECK_MS = 5 * 60_000;
/** A first search of Windows Update can take many minutes. */
const WINDOWS_CHECK_MS = 15 * 60_000;
/** One request answers within this, so no proxy cuts it off. */
const ANSWER_MS = 20_000;
/** A check nobody picked up is thrown away. */
const KEEP_MS = 2 * 60_000;

const empty = (hostId: number): UpkeepCheck => ({
  hostId,
  problem: null,
  error: null,
  warning: null,
  manager: null,
  packages: [],
  security: null,
  held: 0,
  kernel: false,
  self: false,
});

/** The start id of the machine Termix runs on. A container shares it. */
async function ownBootId(): Promise<string> {
  try {
    return (await readFile("/proc/sys/kernel/random/boot_id", "utf8")).trim();
  } catch {
    return "";
  }
}

export interface CheckOptions {
  password: string;
  /** False only looks whether the host can be reached as root. */
  updates: boolean;
}

/** `true` when root can be had, which a restart needs. */
const ROOT_SCRIPT = `cat /proc/sys/kernel/random/boot_id 2>/dev/null || hostname`;

async function checkHost(
  shell: HostShell,
  host: MetricsHost,
  { password, updates }: CheckOptions,
): Promise<UpkeepCheck> {
  const base = empty(host.id);
  const platform = await shell.platform(host);
  if (platform === "windows") {
    if (!updates) return base;
    const result = await shell.powerShell(
      host,
      windowsCheckScript(),
      WINDOWS_CHECK_MS,
    );
    const found = parseWindowsCheck(result.stdout);
    if (!found.admin) return { ...base, problem: "not_allowed" };
    if (found.error) return { ...base, problem: "failed", error: found.error };
    return {
      ...base,
      manager: "windows",
      packages: found.packages,
      security: found.security,
      self: found.name.toLowerCase() === hostname().toLowerCase(),
    };
  }
  if (platform === "darwin" && updates) {
    return { ...base, problem: "unsupported" };
  }
  const result = await shell.posix(
    host,
    updates ? checkScript() : ROOT_SCRIPT,
    { root: true, password, timeoutMs: CHECK_MS },
  );
  assertRan(result, { password: !!password });
  if (!updates) {
    const said = result.stdout.trim();
    return {
      ...base,
      self: said !== "" && [await ownBootId(), hostname()].includes(said),
    };
  }
  const found = parseCheck(result.stdout);
  const ownId = await ownBootId();
  return {
    ...base,
    manager: found.manager,
    problem: found.image
      ? "image"
      : !found.manager
        ? "unsupported"
        : found.error !== null
          ? "failed"
          : null,
    error: found.error,
    warning: found.warning,
    packages: found.packages,
    security: found.security,
    held: found.held,
    kernel: found.packages.some((entry) => isKernel(entry.name)),
    self: ownId !== "" && found.bootId === ownId,
  };
}

/**
 * Checks can take longer than one request may. The first answer then says so,
 * and asking again waits for the same check.
 */
export class UpkeepChecks {
  private readonly running = new Map<string, Promise<UpkeepCheck>>();

  constructor(
    private readonly shell: HostShell,
    private readonly answerMs = ANSWER_MS,
  ) {}

  async check(
    userId: string,
    host: MetricsHost,
    options: CheckOptions,
  ): Promise<UpkeepCheck> {
    const key = `${userId}:${host.id}:${options.updates}`;
    let work = this.running.get(key);
    if (!work) {
      work = this.run(host, options);
      this.running.set(key, work);
      void work.then(() => {
        const timer = setTimeout(() => {
          if (this.running.get(key) === work) this.running.delete(key);
        }, KEEP_MS);
        timer.unref();
      });
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), this.answerMs);
    });
    const answer = await Promise.race([work, late]);
    clearTimeout(timer);
    if (!answer) return { ...empty(host.id), pending: true };
    this.running.delete(key);
    return answer;
  }

  private async run(
    host: MetricsHost,
    options: CheckOptions,
  ): Promise<UpkeepCheck> {
    try {
      return await checkHost(this.shell, host, options);
    } catch (error) {
      const known = error instanceof UpkeepError;
      if (!known && getErrorMessage(error).startsWith("Command timeout")) {
        return {
          ...empty(host.id),
          problem: "failed",
          error: "The host took too long to answer. Try again in a few minutes",
        };
      }
      return {
        ...empty(host.id),
        problem: known ? error.problem : "unreachable",
        error: known ? error.said : getErrorMessage(error),
      };
    }
  }
}
