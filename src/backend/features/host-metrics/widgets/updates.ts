import type { UpdateStatus } from "../../../../types/host-metrics/metrics.js";
import type { FeatureContext } from "../../types.js";

/** "6.1.0-13-amd64" and "6.1.0-9-amd64" are builds of one kernel. */
function flavour(release: string): string {
  return release.replace(/\d+/g, "").replace(/\.+/g, ".");
}

/** A newer build of the running kernel is installed. */
export function newerKernelInstalled(
  running: string,
  installed: string[],
): boolean {
  return installed.some(
    (release) =>
      flavour(release) === flavour(running) &&
      release.localeCompare(running, "en", { numeric: true }) > 0,
  );
}

/**
 * The UPDATES section of a sample. A number is null when the host can't say
 * without refreshing its package lists.
 */
export function readUpdates(
  section: string,
  kernel: string,
  now = new Date(),
): UpdateStatus {
  const values = section
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.includes("="))
    .map((line) => {
      const at = line.indexOf("=");
      return [line.slice(0, at), line.slice(at + 1).trim()] as const;
    });
  const all = (key: string) =>
    values.filter(([name]) => name === key).map(([, value]) => value);
  const count = (key: string) => {
    const [value] = all(key);
    return value !== undefined && /^\d+$/.test(value) ? Number(value) : null;
  };
  const kernels = all("kernel");
  const restarting = count("restarting");
  const needed =
    all("flag").length > 0 ||
    restarting === 1 ||
    count("ksta") === 3 ||
    (kernel !== "" && newerKernelInstalled(kernel, kernels));
  // A container has no kernel of its own, so nothing there can tell.
  const known =
    needed ||
    restarting === 0 ||
    count("ksta") === 1 ||
    kernels.includes(kernel);
  return {
    pending: count("pending"),
    security: count("security"),
    rebootNeeded: known ? needed : null,
    checkedAt: now.toISOString(),
  };
}

const SAVED_KEY = "updates";
/** Keeps the value well under the size one key may have. */
const MAX_SAVED = 2000;

/**
 * The last update check of each host. Saved now and then, so a restart of
 * Termix does not ask every host again.
 */
export class SavedUpdates {
  private hosts: Map<number, UpdateStatus> | null = null;
  private changed = false;

  constructor(private readonly kv: Pick<FeatureContext["kv"], "get" | "set">) {}

  async all(): Promise<Map<number, UpdateStatus>> {
    if (!this.hosts) {
      const saved = await this.kv.get(SAVED_KEY);
      this.hosts ??= new Map(
        Object.entries((saved ?? {}) as Record<string, UpdateStatus>).map(
          ([id, status]) => [Number(id), status],
        ),
      );
    }
    return this.hosts;
  }

  async set(hostId: number, status: UpdateStatus): Promise<void> {
    (await this.all()).set(hostId, status);
    this.changed = true;
  }

  async delete(hostId: number): Promise<void> {
    if ((await this.all()).delete(hostId)) this.changed = true;
  }

  async save(): Promise<void> {
    if (!this.changed || !this.hosts) return;
    this.changed = false;
    const newest = [...this.hosts]
      .sort(([, a], [, b]) => b.checkedAt.localeCompare(a.checkedAt))
      .slice(0, MAX_SAVED);
    await this.kv.set(SAVED_KEY, Object.fromEntries(newest));
  }
}
