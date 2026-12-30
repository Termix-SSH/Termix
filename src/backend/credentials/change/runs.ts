/**
 * Runs a change over all its hosts: one alone first, then a few at a time,
 * jump hosts last. Then the saved credential takes the new login.
 */
import { randomUUID } from "node:crypto";
import { getAuditUsername, logAudit } from "../../audit/audit-logger.js";
import {
  createCurrentCredentialChangeRepository,
  createCurrentCredentialRepository,
  createCurrentHostResolutionRepository,
} from "../../database/repositories/factory.js";
import type {
  ChangeHostRecord,
  ChangeRecord,
} from "../../database/repositories/credential-change-repository.js";
import { UNSETTLED } from "../../database/repositories/credential-change-repository.js";
import { jobs } from "../../jobs/jobs.js";
import type { JobHandle, JobText } from "../../jobs/types.js";
import { authLogger } from "../../logging/logger.js";
import { coreTimers } from "../../schedule/timers.js";
import { ConcurrentLimiter, mapLimit } from "../../utils/limiter.js";
import { HostChange, type HostRows, type Logins } from "./change-host.js";
import { machineOf, planChange, turnsOf, type ChangePlan } from "./eligible.js";
import { dropSecondLogin, loginOf, sameLogin, swapLogins } from "./logins.js";
import type { Login } from "./types.js";

const AT_ONCE = 4;
const RETRY_EVERY_MS = 5 * 60_000;

/** An answer for the caller, with a code the UI has words for. */
export class ChangeError extends Error {
  constructor(
    readonly code:
      | "NOT_FOUND"
      | "BLOCKED"
      | "NO_HOSTS"
      | "SAME_LOGIN"
      | "RUNNING"
      | "UNSURE",
    readonly detail?: string,
  ) {
    super(code);
    this.name = "ChangeError";
  }
}

export interface PublicChangeHost {
  hostId: number;
  name: string;
  state: string;
  reason: string | null;
}

/** What the browser gets. Never a secret, not even sealed. */
export interface PublicChange {
  id: string;
  credentialId: number;
  name: string;
  kind: string;
  status: "running" | "interrupted" | "ended";
  phase: string;
  startedAt: string;
  endedAt: string | null;
  newCredentialId: number | null;
  oldCredentialId: number | null;
  hosts: PublicChangeHost[];
}

interface Run {
  stop: boolean;
  /** The owner asked for it, not a trial that failed. */
  asked?: boolean;
  over?: Promise<void>;
}

function askToStop(run: Run): void {
  run.stop = true;
  run.asked = true;
}

const active = new Map<string, Run>();
/** Test seam: waits until a run has let go of its change. */
export async function runOver(id: string): Promise<void> {
  await active.get(id)?.over;
}

/** Credentials a start is being made for, so two can't race. */
const starting = new Set<number>();

function publicChange(
  change: ChangeRecord,
  rows: ChangeHostRecord[],
): PublicChange {
  return {
    id: change.id,
    credentialId: change.credentialId,
    name: change.credentialName,
    kind: change.kind,
    status: change.status as PublicChange["status"],
    phase: change.phase,
    startedAt: change.startedAt,
    endedAt: change.endedAt,
    newCredentialId: change.newCredentialId,
    oldCredentialId: change.oldCredentialId,
    hosts: rows.map((row) => ({
      hostId: row.hostId,
      name: row.name,
      state: row.state,
      reason: row.reason,
    })),
  };
}

async function owned(userId: string, id: string): Promise<ChangeRecord> {
  const change = await createCurrentCredentialChangeRepository().find(id);
  if (!change || change.userId !== userId) throw new ChangeError("NOT_FOUND");
  return change;
}

export async function listChanges(userId: string): Promise<PublicChange[]> {
  const changes = createCurrentCredentialChangeRepository();
  const out: PublicChange[] = [];
  for (const change of await changes.listForUser(userId)) {
    out.push(publicChange(change, await changes.listHosts(change.id)));
  }
  return out;
}

export async function readChange(
  userId: string,
  id: string,
): Promise<PublicChange> {
  const change = await owned(userId, id);
  return publicChange(
    change,
    await createCurrentCredentialChangeRepository().listHosts(id),
  );
}

/** Puts the picked hosts in the order they are changed in. */
export function orderHosts(
  plan: ChangePlan,
  picked: number[],
  first?: number,
): ChangePlan["hosts"] {
  const byId = new Map(plan.hosts.map((host) => [host.id, host]));
  const ids = new Set(picked);
  for (const id of picked) byId.get(id)?.with.forEach((same) => ids.add(same));
  const hosts = plan.hosts.filter((host) => ids.has(host.id));
  const lead = (host: ChangePlan["hosts"][number]) =>
    host.id === first && host.turn === 0 ? 0 : 1;
  return hosts.sort((a, b) => a.turn - b.turn || lead(a) - lead(b));
}

export interface StartInput {
  userId: string;
  credentialId: number;
  hostIds: number[];
  /** The host that goes first, alone. */
  firstHostId?: number;
  next: Login;
}

export async function startChange(input: StartInput): Promise<PublicChange> {
  const { userId, credentialId } = input;
  if (starting.has(credentialId)) throw new ChangeError("RUNNING");
  starting.add(credentialId);
  try {
    const plan = await planChange(userId, credentialId, input.next.kind);
    if (!plan) throw new ChangeError("NOT_FOUND");
    if (plan.block === "running") throw new ChangeError("RUNNING");
    if (plan.block) throw new ChangeError("BLOCKED", plan.block);
    const hosts = orderHosts(plan, input.hostIds, input.firstHostId);
    if (hosts.length === 0) throw new ChangeError("NO_HOSTS");
    const blocked = hosts.find((host) => host.block);
    if (blocked) throw new ChangeError("BLOCKED", blocked.block!);

    const saved =
      await createCurrentCredentialRepository().findDecryptedByIdForUser(
        userId,
        credentialId,
      );
    const old = loginOf(saved!);
    // The account keeps its password when it gets a key.
    const next =
      input.next.kind === "key"
        ? { ...input.next, password: old.password }
        : input.next;
    if (sameLogin(old, next)) throw new ChangeError("SAME_LOGIN");

    const changes = createCurrentCredentialChangeRepository();
    // Whatever is left of an earlier change was about the login that goes now.
    for (const before of await changes.listForCredential(credentialId)) {
      await finishChange(before.userId, before.id, false);
    }
    const change = await changes.create(
      {
        id: randomUUID(),
        userId,
        credentialId,
        credentialName: plan.name,
        kind: next.kind,
        status: "running",
        newSyncId: randomUUID(),
        oldSyncId: randomUUID(),
        startedAt: new Date().toISOString(),
      },
      { old, next },
      hosts.map((host) => ({ hostId: host.id, name: host.name })),
    );
    const rows = await changes.listHosts(change.id);
    begin(change, rows);
    return publicChange(change, rows);
  } finally {
    starting.delete(credentialId);
  }
}

/** Goes on with the hosts that kept the old login or were never reached. */
export async function continueChange(
  userId: string,
  id: string,
): Promise<PublicChange> {
  const change = await owned(userId, id);
  if (active.has(id)) throw new ChangeError("RUNNING");
  active.set(id, { stop: false });
  try {
    const changes = createCurrentCredentialChangeRepository();
    const again = { status: "running", endedAt: null };
    await changes.update(id, again);
    Object.assign(change, again);
    const rows = await changes.listHosts(id);
    const kept = rows.filter((row) => row.state === "kept");
    const waiting = { state: "waiting", reason: null };
    await changes.updateHosts(
      kept.map((row) => row.id),
      waiting,
    );
    for (const row of kept) Object.assign(row, waiting);
    begin(change, rows);
    return publicChange(change, rows);
  } catch (error) {
    active.delete(id);
    throw error;
  }
}

/** Starts no more hosts. The ones being changed are seen through. */
export async function stopChange(userId: string, id: string): Promise<void> {
  await owned(userId, id);
  const run = active.get(id);
  if (run) askToStop(run);
}

/** Forgets both logins. What each host uses stays as it is. */
export async function finishChange(
  userId: string,
  id: string,
  force: boolean,
): Promise<void> {
  const change = await owned(userId, id);
  if (active.has(id)) throw new ChangeError("RUNNING");
  active.set(id, { stop: false });
  try {
    const changes = createCurrentCredentialChangeRepository();
    const rows = await changes.listHosts(id);
    const open = rows.some((row) => UNSETTLED.includes(row.state));
    // The only copy of a login a host may have must not go by accident.
    if (open && !force) throw new ChangeError("UNSURE");
    await settleLogins(change, rows, changes.openLogins(change));
    await changes.delete(id);
  } finally {
    active.delete(id);
  }
}

/** The saved credentials after a run, whatever came of it. */
async function settleLogins(
  change: ChangeRecord,
  rows: ChangeHostRecord[],
  logins: Logins,
): Promise<void> {
  if (rows.some((row) => row.state === "done") || change.phase === "swapped") {
    await swapLogins(change, logins);
    await dropSecondLogin(change, "old");
  } else {
    await dropSecondLogin(change, "new");
  }
}

interface Group {
  rows: HostRows;
  turn: number;
  /** The address of the server the account is on. */
  server: string;
}

const servers = new Map<string, ConcurrentLimiter>();

/**
 * One account at a time on a server. Some systems (busybox) lose a password
 * when two are set in the same moment.
 */
async function inTurn(
  server: string,
  work: () => Promise<unknown>,
): Promise<void> {
  const line = servers.get(server) ?? new ConcurrentLimiter(1);
  servers.set(server, line);
  try {
    await line.run(work);
  } finally {
    if (!line.activeCount && !line.pendingCount) servers.delete(server);
  }
}

async function groupsOf(
  change: ChangeRecord,
  rows: ChangeHostRecord[],
): Promise<Group[]> {
  const [all, credentials] = await Promise.all([
    createCurrentHostResolutionRepository().findHostsByUserId(change.userId),
    createCurrentCredentialRepository().listDecryptedByUserId(change.userId),
  ]);
  const byId = new Map(all.map((host) => [host.id, host]));
  const inRun = rows.flatMap((row) => byId.get(row.hostId) ?? []);
  const turns = turnsOf(inRun);
  const groups = new Map<string, Group>();
  for (const row of rows) {
    const host = byId.get(row.hostId);
    const machine = host ? machineOf(host, credentials) : `gone-${row.hostId}`;
    // Entries with different outcomes so far each go their own way.
    const key = `${row.state} ${machine}`;
    const group = groups.get(key);
    const turn = turns.get(row.hostId) ?? 0;
    if (group) {
      group.rows.push(row);
      group.turn = Math.max(group.turn, turn);
    } else {
      const server = host?.ip.trim().toLowerCase() ?? "";
      groups.set(key, { rows: [row], turn, server });
    }
  }
  return [...groups.values()];
}

function begin(change: ChangeRecord, rows: ChangeHostRecord[]): void {
  const run: Run = { stop: false };
  active.set(change.id, run);
  const job = jobs.start({
    id: change.id,
    ownerId: change.userId,
    kind: "credential-change",
    featureId: "credentials",
    title: {
      key: "jobs.title.credentialChange",
      params: { name: change.credentialName },
    },
    hostIds: rows.map((row) => row.hostId),
    link: { tabType: "credentials", data: { changeId: change.id } },
    persist: true,
    stop: () => askToStop(run),
  });
  run.over = work(change, rows, run, job)
    .catch(async (error) => {
      authLogger.error("Changing a login on hosts stopped", error, {
        operation: "credential_change_run",
      });
      job.fail({ key: "jobs.detail.credentialChange.stopped" });
      // As after a restart: the owner can go on, and open hosts are settled.
      await createCurrentCredentialChangeRepository().update(change.id, {
        status: "interrupted",
      });
    })
    .catch((error) =>
      authLogger.error("Could not save that a login change stopped", error, {
        operation: "credential_change_run",
      }),
    )
    .finally(() => active.delete(change.id));
}

async function work(
  change: ChangeRecord,
  rows: ChangeHostRecord[],
  run: Run,
  job: JobHandle,
): Promise<void> {
  const changes = createCurrentCredentialChangeRepository();
  const logins = changes.openLogins(change);
  const progress = () =>
    job.update({
      progress: {
        done: rows.filter(
          (row) => !["waiting", "changing", "removing"].includes(row.state),
        ).length,
        total: rows.length,
        unit: "items",
      },
    });
  progress();

  // First the ones a stopped server left in the middle.
  const cut = rows.filter((row) => UNSETTLED.includes(row.state));
  for (const group of await groupsOf(change, cut)) {
    await new HostChange(change, group.rows, logins).settle();
  }

  const waiting = rows.filter((row) => row.state === "waiting");
  const groups = await groupsOf(change, waiting);
  const once = (group: Group) =>
    inTurn(group.server, async () => {
      if (run.stop) return;
      await new HostChange(change, group.rows, logins).run();
      progress();
    });

  const trial = groups.find((group) => group.turn === 0) ?? groups[0];
  const proven = rows.some((row) => row.state === "done");
  let rest = groups;
  if (trial && !proven) {
    await once(trial);
    rest = groups.filter((group) => group !== trial);
    // One that did not work is enough to know.
    if (trial.rows[0].state !== "done") run.stop = true;
  }
  const turns = [...new Set(rest.map((group) => group.turn))].sort(
    (a, b) => a - b,
  );
  for (const turn of turns) {
    await mapLimit(
      rest.filter((group) => group.turn === turn),
      AT_ONCE,
      once,
    );
  }
  await end(change, rows, logins, job, run);
}

async function end(
  change: ChangeRecord,
  rows: ChangeHostRecord[],
  logins: Logins,
  job: JobHandle,
  run: Run,
): Promise<void> {
  await settleLogins(change, rows, logins);
  const count = (state: string) =>
    rows.filter((row) => row.state === state).length;
  const done = count("done");
  const unsure = count("unsure");
  const ended = { status: "ended", endedAt: new Date().toISOString() };
  await createCurrentCredentialChangeRepository().update(change.id, ended);
  Object.assign(change, ended);
  const detail: JobText = {
    key: unsure
      ? "jobs.detail.credentialChange.unsure"
      : "jobs.detail.credentialChange.done",
    params: { done, total: rows.length, unsure },
  };
  if (done === rows.length) job.done(detail);
  else if (run.asked && !unsure) job.stopped(detail);
  else job.fail(detail);
  await logAudit({
    userId: change.userId,
    username: await getAuditUsername(change.userId),
    action: "change_credential_on_hosts_done",
    resourceType: "credential",
    resourceId: String(change.credentialId),
    resourceName: change.credentialName,
    details: JSON.stringify({
      done,
      kept: count("kept"),
      unsure,
      waiting: count("waiting"),
    }),
    success: done === rows.length,
  });
}

/**
 * After a restart: finds out what each cut off host has, says so, and leaves
 * going on to the owner. Hosts that did not answer are asked again later.
 */
export async function recoverChanges(): Promise<void> {
  const changes = createCurrentCredentialChangeRepository();
  const open = await changes.listOpen();
  for (const change of open) {
    if (change.status !== "running") continue;
    change.status = "interrupted";
    await changes.update(change.id, { status: "interrupted" });
    const rows = await changes.listHosts(change.id);
    jobs.restore([
      {
        id: change.id,
        ownerId: change.userId,
        kind: "credential-change",
        title: {
          key: "jobs.title.credentialChange",
          params: { name: change.credentialName },
        },
        hostIds: rows.map((row) => row.hostId),
        startedAt: change.startedAt,
        endedAt: new Date().toISOString(),
        link: { tabType: "credentials", data: { changeId: change.id } },
      },
    ]);
  }
  await settleOpen();
}

/** One round over the hosts nobody knows the login of. */
export async function settleOpen(): Promise<void> {
  const changes = createCurrentCredentialChangeRepository();
  for (const change of await changes.listUnsettled()) {
    if (active.has(change.id)) continue;
    active.set(change.id, { stop: false });
    try {
      const logins = changes.openLogins(change);
      if (change.phase === "swapped") await swapLogins(change, logins);
      const rows = await changes.listHosts(change.id);
      const cut = rows.filter(
        (row) =>
          UNSETTLED.includes(row.state) &&
          // Asking again when both were refused would only lock the account.
          !(row.state === "unsure" && row.reason === "neither"),
      );
      for (const group of await groupsOf(change, cut)) {
        await new HostChange(change, group.rows, logins).settle();
      }
      if (cut.length > 0 && change.status === "ended") {
        await settleLogins(change, rows, logins);
      }
    } catch (error) {
      authLogger.error("Checking the hosts of a cut off change failed", error, {
        operation: "credential_change_settle",
      });
    } finally {
      active.delete(change.id);
    }
  }
}

export function startCredentialChanges(): void {
  void recoverChanges().catch((error) =>
    authLogger.error("Could not look at cut off login changes", error, {
      operation: "credential_change_recover",
    }),
  );
  coreTimers.every(RETRY_EVERY_MS, settleOpen, { id: "credential-changes" });
}
