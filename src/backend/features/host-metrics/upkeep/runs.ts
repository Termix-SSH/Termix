/**
 * Updates, restarts and shut downs on one or many hosts. Each run is a job,
 * and is saved while it goes on, so a restart of Termix picks it up again.
 */
import { randomBytes, randomUUID } from "node:crypto";
import type { HostPlatform } from "../../../hosts/commands.js";
import { jobs } from "../../../jobs/jobs.js";
import { writeJobReopen } from "../../../jobs/history.js";
import type { JobHandle } from "../../../jobs/types.js";
import type {
  UpkeepAction,
  UpkeepHostRun,
  UpkeepRun,
} from "../../../../types/host-metrics/upkeep.js";
import type { FeatureLogger } from "../../shared/logger.js";
import type { FeatureContext } from "../../types.js";
import { getErrorMessage } from "../../../utils/error-message.js";
import type { MetricsHost } from "../helpers.js";
import {
  follow,
  keepEnd,
  readable,
  updateFailure,
  warningOf,
} from "./follow.js";
import {
  assertRan,
  NO_LOGIN,
  UpkeepError,
  type HostShell,
} from "./host-shell.js";
import type { PlannedOutages } from "./planned.js";
import { followScript, forgetScript, startScript } from "./posix.js";
import {
  BOOT_SCRIPT,
  powerScript,
  readBootMark,
  restartedSince,
  WINDOWS_BOOT_SCRIPT,
  windowsPowerScript,
} from "./power.js";
import {
  windowsFollowScript,
  windowsForgetScript,
  windowsStartScript,
} from "./windows.js";

const KEEP_RUNS = 20;
const RUN_CONCURRENCY = 4;
export const MAX_UPKEEP_HOSTS = 200;
const KV_PREFIX = "upkeep-run:";

const START_MS = 60_000;
const READ_MS = 30_000;
const POWER_POLL_MS = 5_000;
/** How long a host may take to come back. */
const BACK_MS = 15 * 60_000;
/** Still up on the old start after this long: it is not going to restart. */
const STUCK_MS = 5 * 60_000;
/** Checks can be this late to see that the host is back. */
const CALM_MS = 3 * 60_000;

/** What it takes to pick a host up again. Never a password. */
interface HostProgress {
  platform: HostPlatform;
  /** Names the folder of the update on the host. */
  token?: string;
  boot?: string;
  begunAt: number;
}

interface SavedRun {
  userId: string;
  run: UpkeepRun;
  progress: Record<string, HostProgress>;
}

interface Active extends SavedRun {
  job: JobHandle;
  passwordFor: (hostId: number) => string;
  stopped: boolean;
}

export interface UpkeepDeps {
  ctx: Pick<FeatureContext, "asUser" | "audit" | "hosts" | "kv" | "notify">;
  log: FeatureLogger;
  shell: HostShell;
  planned: Pick<PlannedOutages, "set" | "end" | "stayOff">;
  resolve(hostId: number, userId: string): Promise<MetricsHost | null>;
  /** Reads the update count again. Null when the host can't say. */
  refresh(host: MetricsHost): Promise<{ rebootNeeded: boolean | null } | null>;
  jobs?: Pick<typeof jobs, "start">;
  reopen?: typeof writeJobReopen;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/** Termix stops. The run stays saved and goes on after the next start. */
class Paused extends Error {}

const AUDIT_ACTION: Record<UpkeepAction, string> = {
  updates: "host_updates_install",
  restart: "host_restart",
  shutdown: "host_shutdown",
};

const newHost = (host: { id: number; name: string }): UpkeepHostRun => ({
  hostId: host.id,
  hostName: host.name,
  state: "waiting",
  problem: null,
  error: null,
  warning: null,
  output: "",
  durationMs: null,
  rebootNeeded: null,
});

const noPassword = () => "";

const isOver = (host: UpkeepHostRun) =>
  host.state === "ok" || host.state === "failed" || host.state === "skipped";

export class UpkeepRuns {
  private readonly byUser = new Map<string, UpkeepRun[]>();
  /** Hosts something runs on, so two people never do two things at once. */
  private readonly busy = new Set<number>();
  private readonly now: () => number;
  private readonly wait: (ms: number) => Promise<void>;
  private readonly timers = new Map<
    ReturnType<typeof setTimeout>,
    () => void
  >();
  private disposed = false;
  private saving: Promise<void> = Promise.resolve();

  constructor(private readonly deps: UpkeepDeps) {
    this.now = deps.now ?? Date.now;
    this.wait =
      deps.sleep ??
      ((ms) =>
        new Promise((resolve) => {
          const timer = setTimeout(() => {
            this.timers.delete(timer);
            resolve();
          }, ms);
          this.timers.set(timer, resolve);
        }));
  }

  dispose(): void {
    this.disposed = true;
    for (const [timer, resolve] of this.timers) {
      clearTimeout(timer);
      resolve();
    }
    this.timers.clear();
  }

  get(userId: string, id: string): UpkeepRun | null {
    return this.byUser.get(userId)?.find((run) => run.id === id) ?? null;
  }

  /** Starts the run and returns at once. `done` settles when it ends. */
  start(
    userId: string,
    input: {
      action: UpkeepAction;
      securityOnly: boolean;
      hosts: { id: number; name: string }[];
      /** A typed sudo password, only for the hosts it was typed for. */
      passwordFor: (hostId: number) => string;
    },
  ): { run: UpkeepRun; done: Promise<void> } {
    const run: UpkeepRun = {
      id: randomUUID(),
      jobId: randomUUID(),
      action: input.action,
      securityOnly: input.securityOnly,
      startedAt: new Date(this.now()).toISOString(),
      endedAt: null,
      state: "running",
      hosts: input.hosts.map(newHost),
    };
    return { run, done: this.launch(userId, run, {}, input.passwordFor) };
  }

  /** Goes on with what a restart of Termix cut off. */
  async resume(): Promise<void> {
    const { kv } = this.deps.ctx;
    const keys = (await kv.list()).filter((key) => key.startsWith(KV_PREFIX));
    for (const key of keys) {
      const saved = (await kv.get(key)) as SavedRun | null;
      if (!saved?.run?.hosts) {
        await kv.delete(key);
        continue;
      }
      const { userId, run, progress } = saved;
      for (const host of run.hosts) {
        // A typed password is gone, so nothing new starts on its own.
        if (isOver(host) || progress[host.hostId]) continue;
        host.state = "skipped";
        host.problem = "termix_restarted";
      }
      void this.launch(userId, run, progress, noPassword);
      void (this.deps.reopen ?? writeJobReopen)(run.jobId, "interrupted");
    }
  }

  private launch(
    userId: string,
    run: UpkeepRun,
    progress: SavedRun["progress"],
    passwordFor: Active["passwordFor"],
  ): Promise<void> {
    const kept = this.byUser.get(userId) ?? [];
    this.byUser.set(userId, [run, ...kept].slice(0, KEEP_RUNS));
    const [first] = run.hosts;
    const active: Active = {
      userId,
      run,
      progress,
      passwordFor,
      stopped: false,
      job: (this.deps.jobs ?? jobs).start({
        id: run.jobId,
        ownerId: userId,
        kind: "host-upkeep",
        featureId: "host-metrics",
        title: {
          key: `jobs.title.upkeep.${run.action}${run.hosts.length > 1 ? "Many" : ""}`,
          params: { name: first.hostName, count: run.hosts.length },
        },
        hostIds: run.hosts.map((host) => host.hostId),
        link: {
          tabType: run.hosts.length > 1 ? "hosts" : "host-metrics",
          ...(run.hosts.length > 1 ? {} : { hostId: first.hostId }),
          action: "host-metrics.upkeepRun",
          data: { runId: run.id },
        },
        persist: true,
        // What runs on a host is never cut off, only the rest is left out.
        ...(run.hosts.length > 1 && {
          stop: () => {
            active.stopped = true;
          },
        }),
      }),
    };
    return this.deps.ctx.asUser(userId, () => this.work(active));
  }

  private async work(active: Active): Promise<void> {
    const { run, job } = active;
    await this.save(active);
    this.report(active);
    const todo = run.hosts.filter((host) => !isOver(host));
    const worker = async () => {
      for (;;) {
        // After a stop, only what a restart of Termix cut off goes on.
        const next = active.stopped
          ? todo.findIndex((host) => active.progress[host.hostId])
          : 0;
        const [host] = next < 0 ? [] : todo.splice(next, 1);
        if (!host) return;
        await this.runHost(active, host);
      }
    };
    try {
      await Promise.all(
        Array.from({ length: Math.min(RUN_CONCURRENCY, todo.length) }, worker),
      );
    } catch (error) {
      if (error instanceof Paused) return;
      throw error;
    }
    for (const host of run.hosts) {
      if (host.state === "waiting") host.state = "skipped";
    }
    active.passwordFor = noPassword;
    run.endedAt = new Date(this.now()).toISOString();
    run.state = active.stopped ? "stopped" : "done";
    await this.forgetSaved(run.id);
    this.finishJob(run, job);
  }

  private finishJob(run: UpkeepRun, job: JobHandle): void {
    if (run.state === "stopped") return job.stopped();
    const failed = run.hosts.filter((host) => host.state !== "ok");
    const [first] = run.hosts;
    if (failed.length > 0) {
      return job.fail(
        run.hosts.length > 1
          ? {
              key: "jobs.detail.upkeep.failedOn",
              params: { failed: failed.length, total: run.hosts.length },
            }
          : { key: `jobs.detail.upkeep.problem.${first.problem ?? "failed"}` },
      );
    }
    if (run.action === "restart" && run.hosts.length === 1) {
      return job.done({
        key: "jobs.detail.upkeep.back",
        params: { seconds: Math.round((first.durationMs ?? 0) / 1000) },
      });
    }
    const waiting = run.hosts.filter((host) => host.rebootNeeded).length;
    job.done(
      run.action === "updates" && waiting > 0
        ? {
            key: "jobs.detail.upkeep.restartNeeded",
            params: { count: waiting },
          }
        : null,
    );
  }

  private report({ run, job }: Active): void {
    const total = run.hosts.length;
    const lost = run.hosts.some((host) => host.state === "reconnecting");
    job.update({
      ...(total > 1 && {
        progress: {
          done: run.hosts.filter(isOver).length,
          total,
          unit: "items",
        },
      }),
      detail: lost ? { key: "jobs.detail.upkeep.reconnecting" } : null,
    });
  }

  private setState(
    active: Active,
    host: UpkeepHostRun,
    state: UpkeepHostRun["state"],
  ): void {
    if (host.state === state) return;
    host.state = state;
    this.report(active);
  }

  private async runHost(active: Active, host: UpkeepHostRun): Promise<void> {
    const { run, userId } = active;
    const begun = active.progress[host.hostId];
    const startedAt = begun?.begunAt ?? this.now();
    if (this.busy.has(host.hostId)) {
      host.problem = "busy";
      this.setState(active, host, "failed");
      return this.audit(run, host);
    }
    this.busy.add(host.hostId);
    this.setState(active, host, "running");
    try {
      const target = await this.reachable(host, userId, !!begun);
      if (run.action === "updates") await this.update(active, host, target);
      else await this.power(active, host, target);
      host.durationMs = this.now() - startedAt;
      this.setState(active, host, "ok");
    } catch (error) {
      if (this.disposed || error instanceof Paused) throw new Paused();
      host.durationMs = this.now() - startedAt;
      host.problem =
        error instanceof UpkeepError ? error.problem : "unreachable";
      host.error =
        error instanceof UpkeepError ? error.said : getErrorMessage(error);
      this.setState(active, host, "failed");
    } finally {
      this.busy.delete(host.hostId);
    }
    await this.audit(run, host);
    await this.save(active);
  }

  /** The host, when this person may still change it. */
  private async reachable(
    host: UpkeepHostRun,
    userId: string,
    begun: boolean,
  ): Promise<MetricsHost> {
    for (let left = begun ? 60 : 0; ; left--) {
      const access = await this.deps.ctx.hosts.checkAccess(host.hostId, "edit");
      // What already runs on the host is followed to its end.
      if (!access.hasAccess && !begun) throw new UpkeepError("not_allowed");
      const target = await this.deps
        .resolve(host.hostId, userId)
        .catch(() => null);
      if (target) return target;
      // Right after a start the user's logins may not be open yet.
      if (left <= 0) throw new UpkeepError("unreachable", NO_LOGIN);
      await this.sleep(30_000);
    }
  }

  private async sleep(ms: number): Promise<void> {
    await this.wait(ms);
    if (this.disposed) throw new Paused();
  }

  private async progressOf(
    active: Active,
    host: UpkeepHostRun,
    target: MetricsHost,
    first: (platform: HostPlatform) => Promise<Partial<HostProgress>>,
  ): Promise<{ progress: HostProgress; begun: boolean }> {
    const before = active.progress[host.hostId];
    if (before) return { progress: before, begun: true };
    const platform = await this.deps.shell.platform(target);
    const progress: HostProgress = {
      platform,
      begunAt: this.now(),
      ...(await first(platform)),
    };
    // Saved before anything happens, so it is never lost track of.
    active.progress[host.hostId] = progress;
    await this.save(active);
    return { progress, begun: false };
  }

  private async update(
    active: Active,
    host: UpkeepHostRun,
    target: MetricsHost,
  ): Promise<void> {
    const { shell } = this.deps;
    const { progress, begun } = await this.progressOf(
      active,
      host,
      target,
      async (platform) => {
        if (platform === "darwin") throw new UpkeepError("unsupported");
        return { token: randomBytes(12).toString("hex") };
      },
    );
    const token = progress.token ?? "";
    const windows = progress.platform === "windows";
    if (!begun) {
      await this.startUpdate(active, target, token, windows);
    }
    let output = "";
    const code = await follow({
      read: (offset) =>
        windows
          ? shell.powerShell(
              target,
              windowsFollowScript(token, offset),
              READ_MS,
            )
          : shell.posix(target, followScript(token, offset), {
              timeoutMs: READ_MS,
            }),
      reconnect: () => shell.drop(host.hostId),
      sleep: (ms) => this.sleep(ms),
      now: this.now,
      onOutput: (text) => {
        output = keepEnd(output + text);
        host.output = readable(output);
      },
      onLost: (lost) =>
        this.setState(active, host, lost ? "reconnecting" : "running"),
    });
    await (
      windows
        ? shell.powerShell(target, windowsForgetScript(token), READ_MS)
        : shell.posix(target, forgetScript(token), { timeoutMs: READ_MS })
    ).catch(() => undefined);
    host.warning = warningOf(output);
    await this.refresh(host, target);
    if (code !== 0) throw updateFailure(output);
  }

  private async startUpdate(
    active: Active,
    target: MetricsHost,
    token: string,
    windows: boolean,
  ): Promise<void> {
    const { shell } = this.deps;
    const { securityOnly } = active.run;
    const password = active.passwordFor(target.id);
    let result;
    try {
      result = windows
        ? await shell.powerShell(
            target,
            windowsStartScript(token, securityOnly),
            START_MS,
          )
        : await shell.posix(target, startScript(token, securityOnly), {
            root: true,
            password,
            timeoutMs: START_MS,
          });
    } catch {
      // It may have started all the same. Following it finds out.
      return;
    }
    // Cut off before it could answer.
    if (result.code === null) return;
    assertRan(result, { password: !!password });
  }

  private async refresh(
    host: UpkeepHostRun,
    target: MetricsHost,
  ): Promise<void> {
    try {
      const status = await this.deps.refresh(target);
      host.rebootNeeded = status?.rebootNeeded ?? null;
    } catch (error) {
      this.deps.log.warn("Could not read the update state again", {
        operation: "upkeep_refresh",
        hostId: host.hostId,
        error: getErrorMessage(error),
      });
    }
  }

  private async bootMark(
    target: MetricsHost,
    windows: boolean,
  ): Promise<string | null> {
    const { shell } = this.deps;
    const result = windows
      ? await shell.powerShell(target, WINDOWS_BOOT_SCRIPT, READ_MS)
      : await shell.posix(target, BOOT_SCRIPT, { timeoutMs: READ_MS });
    return readBootMark(result.stdout);
  }

  private async power(
    active: Active,
    host: UpkeepHostRun,
    target: MetricsHost,
  ): Promise<void> {
    const { planned } = this.deps;
    const action = active.run.action === "restart" ? "restart" : "shutdown";
    const { progress, begun } = await this.progressOf(
      active,
      host,
      target,
      async (platform) => {
        const boot = await this.bootMark(target, platform === "windows");
        if (!boot) throw new UpkeepError("unsupported");
        return { boot };
      },
    );
    const windows = progress.platform === "windows";
    const from = progress.begunAt;
    await planned.set(host.hostId, from, from + BACK_MS + CALM_MS);
    try {
      if (!begun) await this.sendPower(active, target, action, windows);
      if (action === "restart") {
        await this.waitForReturn(active, host, target, progress);
      } else if (await this.waitForOff(host, target, progress)) {
        await planned.stayOff(host.hostId, from);
      } else await planned.end(host.hostId, from);
    } catch (error) {
      if (this.disposed) throw new Paused();
      await planned.end(host.hostId, from);
      if (error instanceof UpkeepError && error.problem === "not_back") {
        await this.tellNotBack(active.userId, host);
      }
      throw error;
    }
    if (action === "restart") {
      await planned.set(host.hostId, from, this.now() + CALM_MS);
      await this.refresh(host, target);
    }
  }

  /** The offline alert was held back, so this one takes its place. */
  private async tellNotBack(userId: string, host: UpkeepHostRun) {
    try {
      await this.deps.ctx.notify.send({
        title: `${host.hostName} did not come back after a restart`,
        severity: "critical",
        category: "host-status.offline",
        audience: { userId },
        context: {
          hostId: host.hostId,
          hostName: host.hostName,
          problemKey: `host-status:${host.hostId}`,
        },
      });
    } catch (error) {
      this.deps.log.warn("Could not send an alert about a restart", {
        operation: "upkeep_alert",
        hostId: host.hostId,
        error: getErrorMessage(error),
      });
    }
  }

  private async sendPower(
    active: Active,
    target: MetricsHost,
    action: "restart" | "shutdown",
    windows: boolean,
  ): Promise<void> {
    const { shell } = this.deps;
    const password = active.passwordFor(target.id);
    let result;
    try {
      result = windows
        ? await shell.powerShell(target, windowsPowerScript(action), READ_MS)
        : await shell.posix(target, powerScript(action), {
            root: true,
            password,
            timeoutMs: READ_MS,
          });
    } catch {
      // A host that is going down often cuts the answer off.
      return;
    }
    if (result.code === null || result.code < 0) return;
    assertRan(result, { password: !!password });
  }

  private async waitForReturn(
    active: Active,
    host: UpkeepHostRun,
    target: MetricsHost,
    { boot = "", begunAt, platform }: HostProgress,
  ): Promise<void> {
    const watched = this.now();
    for (;;) {
      await this.sleep(POWER_POLL_MS);
      const waited = this.now() - begunAt;
      try {
        const mark = await this.bootMark(target, platform === "windows");
        if (mark && restartedSince(boot, mark)) return;
        if (mark && waited > STUCK_MS) throw new UpkeepError("not_restarted");
      } catch (error) {
        if (error instanceof UpkeepError) throw error;
        this.deps.shell.drop(host.hostId);
        this.setState(active, host, "reconnecting");
      }
      // Termix may have been off itself, so it looks for a while at least.
      if (waited > BACK_MS && this.now() - watched > STUCK_MS)
        throw new UpkeepError("not_back");
    }
  }

  /** False when the host is already on again. */
  private async waitForOff(
    host: UpkeepHostRun,
    target: MetricsHost,
    { boot = "", begunAt, platform }: HostProgress,
  ): Promise<boolean> {
    for (;;) {
      await this.sleep(POWER_POLL_MS);
      try {
        const mark = await this.bootMark(target, platform === "windows");
        // Off and on again since, which can only be seen after Termix was off.
        if (mark && restartedSince(boot, mark)) return false;
      } catch {
        this.deps.shell.drop(host.hostId);
        return true;
      }
      if (this.now() - begunAt > STUCK_MS) throw new UpkeepError("still_on");
    }
  }

  private async audit(run: UpkeepRun, host: UpkeepHostRun): Promise<void> {
    await this.deps.ctx.audit.record({
      action: AUDIT_ACTION[run.action],
      resourceType: "host",
      resourceId: String(host.hostId),
      resourceName: host.hostName,
      details: run.securityOnly ? "Security updates only" : undefined,
      success: host.state === "ok",
      ...(host.state !== "ok" && {
        errorMessage: host.error ?? host.problem ?? "failed",
      }),
    });
  }

  /** One write at a time, so an older state never lands last. */
  private save({ userId, run, progress }: Active): Promise<void> {
    const saved: SavedRun = {
      userId,
      progress: { ...progress },
      run: {
        ...run,
        hosts: run.hosts.map((host) => ({ ...host, output: "" })),
      },
    };
    return this.queue(() =>
      this.deps.ctx.kv.set(`${KV_PREFIX}${run.id}`, saved),
    );
  }

  private forgetSaved(id: string): Promise<void> {
    return this.queue(async () => {
      await this.deps.ctx.kv.delete(`${KV_PREFIX}${id}`);
    });
  }

  private queue(write: () => Promise<void>): Promise<void> {
    this.saving = this.saving.then(write).catch((error) =>
      this.deps.log.warn("Could not save the state of a run", {
        operation: "upkeep_save",
        error: getErrorMessage(error),
      }),
    );
    return this.saving;
  }
}
