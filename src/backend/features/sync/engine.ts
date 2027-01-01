/**
 * The linked desktop's side of sync, for one link.
 *
 * A pass pushes local edits, then pulls what changed on the server after the
 * saved cursor, then backfills any entity type this device has never pulled
 * (first link, a feature switched on, a category turned back on). Local
 * edits are found the same way the server finds changes: by comparing each
 * row's hash with the one recorded at the last sync.
 */

import type {
  PluginSyncHost,
  SyncEntityInfo,
  SyncLinkInfo,
  SyncLinkPatch,
  SyncPushOp,
  SyncPushResult,
  SyncRecordInfo,
  SyncRow,
} from "../../plugins/sdk/backend.js";
import type { SyncHostExtras } from "../../sync/host.js";
import type { Meeting } from "../../sync/wire.js";
import { breather } from "../../utils/breather.js";
import type { JobHandle } from "../../jobs/types.js";
import type { TrashAnswer } from "../../trash/sync.js";
import {
  type RemoteChange,
  type ChangesPage,
  MAX_PAGES,
  SAFETY_INTERVAL_MS,
  REFRESH_CHECK_MS,
  DELETED_HASH,
  NOT_HERE_HASH,
  FULL_CHECK_MS,
  RETRY_MS,
  type EngineState,
  type LinkAccess,
  nameOf,
  type SyncFailure,
  type EngineLog,
  SyncStopped,
  syncable,
  needsSending,
  isAppliedHere,
  batches,
} from "./engine-parts.js";
import { getErrorMessage } from "../../utils/error-message.js";

export class SyncEngine {
  private running = false;
  private again = false;
  private timer: NodeJS.Timeout | null = null;
  private safety: NodeJS.Timeout | null = null;
  private backoffMs = 0;
  private events: AbortController | null = null;
  private eventsFor: string | null = null;
  private lastRefreshCheck = 0;
  private serverTypes: Set<string> | null = null;
  private stopFns: Array<() => void> = [];
  private alerted = false;
  private lastFullCheck = 0;
  private fullNext = false;
  /** Types with rows that did not make it here, read again in a while. */
  private readonly retryTypes = new Set<string>();
  private lastRetry = 0;
  /** What the server took in this pass, so it surely has it. */
  private readonly justSent = new Set<string>();
  private stopped = false;
  private readonly breathe = breather();
  private current: Promise<void> | null = null;
  /** Shown while this device syncs for the first time. */
  private job: JobHandle | null = null;
  readonly state: EngineState = {
    running: false,
    pending: 0,
    serverTypes: [],
    lastPassAt: null,
    failedTypes: new Map(),
    failedNames: new Map(),
  };

  constructor(
    private readonly host: PluginSyncHost & Partial<SyncHostExtras>,
    private readonly link: LinkAccess,
    private readonly log: EngineLog,
    private readonly applyProxy: (link: SyncLinkInfo | null) => Promise<void>,
  ) {}

  private getLink() {
    return this.link.get();
  }

  private updateLink(patch: SyncLinkPatch) {
    return this.link.update(patch);
  }

  start(): void {
    if (this.safety) return;
    void this.host.entities.ensureCore();
    this.safety = setInterval(() => this.request(0), SAFETY_INTERVAL_MS);
    this.safety.unref?.();
    this.stopFns.push(
      this.host.entities.onLocalWrite(() => this.request(2000)),
    );
    // A plugin that came up may bring entity types to backfill.
    this.stopFns.push(this.host.entities.onChanged(() => this.request(3000)));
    this.request(3000);
  }

  /** Stops for good, and waits for a pass that is under way to give up. */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.safety) clearInterval(this.safety);
    if (this.timer) clearTimeout(this.timer);
    this.safety = this.timer = null;
    this.closeEvents();
    for (const stop of this.stopFns.splice(0)) stop();
    await this.current;
  }

  /**
   * Called before each row. The app stays usable while thousands are written,
   * and nothing more may be written once the link this pass works for is gone.
   */
  private async nextRow(): Promise<void> {
    await this.breathe();
    if (this.stopped) throw new SyncStopped();
  }

  /** Runs a pass after `delayMs`, folding requests that arrive meanwhile. */
  request(delayMs = 0): void {
    if (this.stopped) return;
    if (this.timer) {
      if (delayMs > 0) return;
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.run();
    }, delayMs);
    this.timer.unref?.();
  }

  /**
   * Runs a pass now and waits for it. Full reads the whole feed, to drop rows
   * the server no longer has.
   */
  async syncNow(options: { full?: boolean } = {}): Promise<void> {
    if (options.full) this.fullNext = true;
    if (this.running) {
      this.again = true;
      while (this.running) await new Promise((r) => setTimeout(r, 100));
      return;
    }
    await this.run();
  }

  /** Forgets what the server runs, after a relink or unlink. */
  reset(): void {
    this.serverTypes = null;
    this.state.serverTypes = [];
    this.state.pending = 0;
    this.state.failedTypes.clear();
    this.state.failedNames.clear();
    this.retryTypes.clear();
    this.alerted = false;
    this.backoffMs = 0;
    this.closeEvents();
  }

  private async run(): Promise<void> {
    if (this.stopped) return;
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = this.state.running = true;
    try {
      await (this.current = this.pass());
    } finally {
      this.current = null;
      this.running = this.state.running = false;
      this.state.lastPassAt = new Date().toISOString();
      if (this.again) {
        this.again = false;
        this.request(0);
      }
    }
  }

  private async sortChanges(changes: RemoteChange[]): Promise<RemoteChange[]> {
    const { entities, replica } = this.host;
    const byType = new Map<string, RemoteChange[]>();
    for (const change of changes) {
      const list = byType.get(change.entityType) ?? [];
      list.push(change);
      byType.set(change.entityType, list);
    }
    const types = [...byType.keys()].sort(
      (a, b) =>
        (entities.get(a)?.order ?? 1e6) - (entities.get(b)?.order ?? 1e6),
    );
    const out: RemoteChange[] = [];
    for (const type of types) {
      const list = byType.get(type)!;
      const entity = entities.get(type);
      // Only the latest record of each row matters.
      const latest = new Map<string, RemoteChange>();
      for (const change of list) latest.set(change.syncId, change);
      const live = [...latest.values()].filter((change) => !change.deleted);
      const gone = [...latest.values()].filter((change) => change.deleted);
      if (entity) {
        const bySyncId = new Map(live.map((change) => [change.syncId, change]));
        const ordered = await replica.orderSelfReferences(
          type,
          live.map((change) => ({
            ...(change.row ?? {}),
            syncId: change.syncId,
          })),
        );
        out.push(...ordered.map((row) => bySyncId.get(row.syncId as string)!));
      } else {
        out.push(...live);
      }
      out.push(...gone);
    }
    return out;
  }

  private async pass(): Promise<void> {
    const link = await this.getLink();
    if (!link?.sessionToken) {
      this.closeEvents();
      return;
    }
    await this.updateLink({ status: "syncing" });
    this.job =
      link.lastSyncAt === null
        ? (await import("../../jobs/jobs.js")).jobs.start({
            // One line in the list, also when it takes a few tries.
            id: `first-sync:${link.userId}`,
            ownerId: link.userId,
            featureId: "sync",
            kind: "first-sync",
            title: { key: "jobs.title.firstSync" },
          })
        : null;

    try {
      this.state.failedTypes.clear();
      await this.refreshSession(link);
      const fresh = (await this.getLink())!;
      // Every linked server syncs, but only the one in use says what runs here.
      const active = await this.host.accounts.activeId();
      if (!active || active === fresh.userId) {
        await this.host.plugins.mirror(fresh);
      }

      // A first pass pulls before it pushes, so rows both sides already
      // have are matched up instead of sent back as edits.
      const firstPass = fresh.knownTypes.length === 0;
      const versions = await this.versions(fresh);
      if (!firstPass) {
        if (fresh.options.versions !== versions) await this.compareAll(fresh);
        await this.push(fresh);
        if (this.fullNext || Date.now() - this.lastFullCheck >= FULL_CHECK_MS) {
          this.fullNext = false;
          await this.fullCheck(fresh);
          this.lastFullCheck = Date.now();
        } else {
          await this.pull(fresh);
          await this.retry(fresh);
        }
      }
      await this.backfill((await this.getLink())!);
      if (firstPass) {
        await this.push((await this.getLink())!);
        this.lastFullCheck = Date.now();
      }
      await this.updateLink({ options: { ...fresh.options, versions } });

      // Rows that came before something they point at.
      await this.host.relink?.(link.userId);
      await this.trash((await this.getLink())!);

      this.backoffMs = 0;
      this.alerted = false;
      await this.updateLink({
        status: "idle",
        lastError: null,
        lastSyncAt: new Date().toISOString(),
      });
      const done = (await this.getLink())!;
      await this.applyProxy(done).catch(() => {});
      this.openEvents(done);
      this.job?.done(null);
    } catch (error) {
      if (this.stopped) {
        this.job?.stopped();
        return;
      }
      this.job?.fail();
      await this.fail(error);
    }
  }

  private progress(
    detail: "syncGetting" | "syncSending",
    done: number,
    total: number,
  ): void {
    this.job?.update({
      detail: { key: `jobs.detail.${detail}` },
      progress: { done, total, unit: "items" },
    });
  }

  /** What waits to go out, for a pass that ended before it could send. */
  private async countPending(): Promise<void> {
    const link = await this.getLink();
    if (!link || link.knownTypes.length === 0) return;
    this.state.pending = (await this.outbox(link)).ops.length;
  }

  private async fail(error: unknown): Promise<void> {
    await this.countPending().catch(() => {});
    const remote = this.host.http.isRemoteError(error) ? error : null;
    const message = getErrorMessage(error);
    this.log.warn("Sync pass failed", {
      kind: remote?.kind ?? "internal",
      error: message,
    });

    if (remote?.kind === "signed_out") {
      const link = await this.updateLink({
        status: "signed_out",
        lastError: message,
      });
      await this.applyProxy(link).catch(() => {});
      this.closeEvents();
      if (!this.alerted) {
        this.alerted = true;
        await this.host.alerts.send({
          title: "Sync is paused",
          body: "This device was signed out of the server it syncs with. Sign in again from Sync to keep going.",
          severity: "warning",
          category: "termix.sync.signed_out",
          dedupeKey: "sync:signed_out",
          link: { tab: "sync" },
        });
      }
      return;
    }

    const offline = remote?.kind === "offline";
    await this.updateLink({
      status: offline ? "offline" : "error",
      lastError: message,
    });
    this.backoffMs = Math.min(
      this.backoffMs ? this.backoffMs * 2 : 15_000,
      10 * 60_000,
    );
    this.request(this.backoffMs);
  }

  private async refreshSession(link: SyncLinkInfo): Promise<void> {
    if (Date.now() - this.lastRefreshCheck < REFRESH_CHECK_MS) return;
    const result = await this.host.http.json<{ token: string | null }>(
      link,
      "/sync/v2/session/refresh",
      { method: "POST", body: {} },
    );
    this.lastRefreshCheck = Date.now();
    if (result.token) await this.updateLink({ sessionToken: result.token });
  }

  /** What this app and its server run, to notice an update of either. */
  private async versions(link: SyncLinkInfo): Promise<string> {
    const { version } = await this.host.http.json<{ version?: string }>(
      link,
      "/sync/v2/info",
      { timeoutMs: 15_000 },
    );
    if (version && version !== link.serverVersion) {
      await this.updateLink({ serverVersion: version });
    }
    return `${this.host.info.version()} ${version ?? ""}`;
  }

  /** Fills in what an update of the app or the server added to records. */
  private async compareAll(link: SyncLinkInfo): Promise<void> {
    const { replica, entities, mergeAfterUpdate } = this.host;
    if (!mergeAfterUpdate) return;
    const { userId } = link;
    const types = link.knownTypes.filter(
      (type) => !link.disabledTypes.includes(type),
    );
    if (types.length === 0) return;
    const { changes, restoredTo } = await this.fetchChanges(link, 0, types);
    // Older data than this device has, which the full check looks after.
    if (restoredTo !== null) return;
    const records = await replica.records.list(userId);
    const resolvers = replica.resolvers(userId);
    for (const change of await this.sortChanges(changes)) {
      const { entityType, syncId, revision, row } = change;
      const record = records.get(replica.records.key(entityType, syncId));
      const known = entities.get(entityType);
      if (!known || known.readOnly || !row) continue;
      if (!record || record.deleted || record.revision <= 0) continue;
      await this.nextRow();
      try {
        const ours = await replica.loadRow(
          entityType,
          userId,
          syncId,
          resolvers,
        );
        if (!ours) continue;
        const next = await mergeAfterUpdate(
          entityType,
          ours,
          { row, revision },
          record,
        );
        if (next.conflict) {
          await this.keepOurs(userId, change, change, { resolvers });
        }
        if (next.write) {
          await replica.writeRow(
            entityType,
            userId,
            { ...next.row, syncId },
            resolvers,
          );
        }
        const now = await replica.loadRow(
          entityType,
          userId,
          syncId,
          resolvers,
        );
        await replica.records.put(userId, entityType, syncId, {
          revision,
          hash: next.push ? null : (now?.hash ?? null),
          deleted: false,
        });
      } catch (error) {
        await this.rowFailed(userId, change, error);
      }
    }
  }

  /** This device's rows of one type, or null so the other types still go. */
  private async loadLocal(type: string, userId: string, resolvers: unknown) {
    try {
      const loaded = await this.host.replica.loadRows(type, userId, resolvers);
      if (loaded.failed.size > 0) this.typeFailed(type, "device_unread");
      return loaded;
    } catch (error) {
      this.typeFailed(type, "device_unread", error);
      return null;
    }
  }

  /** Local rows the server does not have in this form yet. */
  async outbox(link: SyncLinkInfo): Promise<{
    ops: SyncPushOp[];
    hashes: Map<string, string>;
  }> {
    const { replica, entities } = this.host;
    const records = await replica.records.list(link.userId);
    const resolvers = replica.resolvers(link.userId);
    const ops: SyncPushOp[] = [];
    const hashes = new Map<string, string>();

    for (const entity of entities.list()) {
      if (entity.readOnly) continue;
      if (!link.knownTypes.includes(entity.type)) continue;
      if (!syncable(entity, link, this.serverTypes)) continue;

      const loaded = await this.loadLocal(entity.type, link.userId, resolvers);
      if (!loaded) continue;
      const { rows, failed } = loaded;
      for (const row of rows.values()) {
        const key = replica.records.key(entity.type, row.syncId);
        const record = records.get(key);
        if (!needsSending(record, row.hash)) continue;
        ops.push({
          entityType: entity.type,
          syncId: row.syncId,
          // The server's version was never here, so it may not be replaced.
          baseRevision:
            record?.hash === NOT_HERE_HASH ? 0 : (record?.revision ?? 0),
          op: "upsert",
          row: row.wire,
        });
        hashes.set(key, row.hash);
      }

      for (const record of records.values()) {
        if (record.entityType !== entity.type || record.deleted) continue;
        if (record.revision === 0) continue;
        if (rows.has(record.syncId) || failed.has(record.syncId)) continue;
        if (entity.covers && !(await entity.covers(record.syncId))) continue;
        if (!needsSending(record, DELETED_HASH)) continue;
        ops.push({
          entityType: entity.type,
          syncId: record.syncId,
          baseRevision: record.revision,
          op: "delete",
        });
      }
    }
    return { ops, hashes };
  }

  private async push(link: SyncLinkInfo): Promise<void> {
    this.justSent.clear();
    const { ops, hashes } = await this.outbox(link);
    this.state.pending = ops.length;
    if (ops.length === 0) return;

    for (const batch of batches(ops)) {
      this.progress("syncSending", ops.length - this.state.pending, ops.length);
      const { results } = await this.host.http.json<{
        results: SyncPushResult[];
      }>(link, "/sync/v2/push", {
        method: "POST",
        body: { ops: batch },
        timeoutMs: 120_000,
      });
      const byKey = new Map(
        batch.map((op) => [
          this.host.replica.records.key(op.entityType, op.syncId),
          op,
        ]),
      );
      for (const result of results) {
        const key = this.host.replica.records.key(
          result.entityType,
          result.syncId,
        );
        const op = byKey.get(key);
        if (!op) continue;
        await this.nextRow();
        if (result.status === "ok") this.justSent.add(key);
        try {
          await this.settle(link, op, result, hashes.get(key) ?? null);
        } catch (error) {
          await this.rowFailed(link.userId, op, error);
        }
      }
      this.state.pending = Math.max(0, this.state.pending - batch.length);
    }
  }

  /** Things deleted for good here or there. Servers before 27.1 have no trash. */
  private async trash(link: SyncLinkInfo): Promise<void> {
    const trash = await this.host.trash?.prepare(link.userId);
    if (!trash) return;
    let answer: TrashAnswer | null = null;
    try {
      answer = await this.host.http.json<TrashAnswer>(link, "/sync/v2/trash", {
        method: "POST",
        body: { purge: trash.purge },
      });
    } catch (error) {
      // Asked again on the next pass.
      if ((error as { status?: number }).status !== 404) return;
    }
    if (answer && !Array.isArray(answer.purged)) return;
    const { records } = this.host.replica;
    const known = await records.list(link.userId);
    await trash.settle(
      answer,
      ({ entityType, syncId }) =>
        (known.get(records.key(entityType, syncId))?.revision ?? 0) > 0,
    );
  }

  private async settle(
    link: SyncLinkInfo,
    op: SyncPushOp,
    result: SyncPushResult,
    hash: string | null,
  ): Promise<void> {
    const userId = link.userId;
    const { replica, entities } = this.host;
    if (!entities.get(op.entityType)) return;

    if (result.status === "ok") {
      await replica.records.put(userId, op.entityType, op.syncId, {
        revision: result.revision,
        hash: op.op === "delete" ? null : hash,
        deleted: op.op === "delete",
      });
      return;
    }

    if (result.status === "rejected") {
      await replica.records.setError(
        userId,
        op.entityType,
        op.syncId,
        result.reason,
        hash ?? DELETED_HASH,
      );
      return;
    }

    // Revision 0 with no row: the server has no record of it at all (lost in
    // a restore, say). Start over so the next pass sends it as new.
    if (!result.deleted && !result.row && result.revision === 0) {
      await replica.records.put(userId, op.entityType, op.syncId, {
        revision: 0,
        hash: null,
        deleted: op.op === "delete",
      });
      if (op.op === "upsert") this.request(1000);
      return;
    }

    // A live row the server could not send says nothing; keep ours to retry.
    if (!result.deleted && !result.row) return;

    // Conflict: the server moved on since this device last saw the row. Its
    // version wins here, and a local edit it replaced is kept for the user.
    const resolvers = replica.resolvers(userId);
    await this.keepOurs(
      userId,
      op,
      { row: result.row, revision: result.revision },
      { resolvers, meeting: op.baseRevision === 0 ? "unseen" : "synced" },
    );
    if (result.deleted) {
      await replica.deleteRow(op.entityType, userId, op.syncId);
      await replica.records.put(userId, op.entityType, op.syncId, {
        revision: result.revision,
        hash: null,
        deleted: true,
      });
      return;
    }
    if (op.op === "delete" && result.revision < op.baseRevision) {
      await this.wentBack(userId, op, op.baseRevision);
    }
    await replica.writeRow(
      op.entityType,
      userId,
      { ...result.row, syncId: op.syncId },
      resolvers,
    );
    const written = await replica.loadRow(
      op.entityType,
      userId,
      op.syncId,
      resolvers,
    );
    await replica.records.put(userId, op.entityType, op.syncId, {
      revision: result.revision,
      hash: written?.hash ?? NOT_HERE_HASH,
      deleted: false,
    });
  }

  private async fetchChanges(
    link: SyncLinkInfo,
    cursor: number,
    types?: string[],
  ): Promise<{
    changes: RemoteChange[];
    cursor: number;
    unread: Set<string>;
    /** Where a server restored from a backup left off. */
    restoredTo: number | null;
    /** False when the feed was longer than one pass reads. */
    whole: boolean;
  }> {
    const all: RemoteChange[] = [];
    const unread = new Set<string>();
    let next = cursor;
    let restoredTo: number | null = null;
    let whole = false;
    for (let page = 0; page < MAX_PAGES; page++) {
      const query = new URLSearchParams({
        cursor: String(next),
        limit: "1000",
        read: String(link.cursor),
      });
      if (types?.length) query.set("types", types.join(","));
      const result = await this.host.http.json<ChangesPage>(
        link,
        `/sync/v2/changes?${query.toString()}`,
        { timeoutMs: 120_000 },
      );
      all.push(...result.changes);
      next = result.nextCursor;
      this.learnTypes(result);
      for (const type of result.unread ?? []) {
        if (types && !types.includes(type)) continue;
        if (link.disabledTypes.includes(type)) continue;
        unread.add(type);
      }
      restoredTo = result.restoredTo ?? restoredTo;
      if (!result.hasMore) {
        whole = true;
        break;
      }
    }
    for (const type of unread) {
      this.typeFailed(type, "server_unread");
      this.retryTypes.add(type);
    }
    return { changes: all, cursor: next, unread, restoredTo, whole };
  }

  private learnTypes(page: ChangesPage): void {
    this.serverTypes = new Set(page.entityTypes.map((entry) => entry.type));
    this.state.serverTypes = page.entityTypes.map((entry) => ({
      type: entry.type,
      owner: entry.owner,
      readOnly: entry.readOnly,
    }));
  }

  private async pull(link: SyncLinkInfo): Promise<void> {
    const { changes, cursor, restoredTo } = await this.fetchChanges(
      link,
      link.cursor,
    );
    if (restoredTo !== null) return this.fullCheck(link);
    const known = new Set(link.knownTypes);
    await this.apply(
      link,
      changes.filter(
        (change) =>
          known.has(change.entityType) &&
          !link.disabledTypes.includes(change.entityType),
      ),
      {},
    );
    await this.updateLink({ cursor });
  }

  /**
   * Reads types again whose rows did not all come over. The cursor has moved
   * past them, so a normal pull never brings them back.
   */
  private async retry(link: SyncLinkInfo): Promise<void> {
    if (Date.now() - this.lastRetry < RETRY_MS) return;
    const types = [...this.retryTypes].filter(
      (type) =>
        link.knownTypes.includes(type) && !link.disabledTypes.includes(type),
    );
    if (types.length === 0) return;
    this.lastRetry = Date.now();
    for (const type of types) this.retryTypes.delete(type);
    const { changes } = await this.fetchChanges(link, 0, types);
    await this.apply(link, changes, { adopt: true });
  }

  private typeFailed(type: string, why: SyncFailure, error?: unknown): void {
    this.state.failedTypes.set(type, why);
    this.log.warn("Could not sync some data", {
      entityType: type,
      why,
      ...(error ? { error: getErrorMessage(error) } : {}),
    });
  }

  /** Keeps the row on the list of errors and reads its type again later. */
  private async rowFailed(
    userId: string,
    row: { entityType: string; syncId: string; row?: SyncRow | null },
    error: unknown,
  ): Promise<void> {
    if (row.row) {
      this.state.failedNames.set(
        this.host.replica.records.key(row.entityType, row.syncId),
        nameOf(row.row),
      );
    }
    this.log.warn("Could not apply a synced change", {
      entityType: row.entityType,
      syncId: row.syncId,
      error: getErrorMessage(error),
    });
    this.retryTypes.add(row.entityType);
    const why: SyncFailure = "not_saved";
    await this.host.replica.records.setError(
      userId,
      row.entityType,
      row.syncId,
      why,
      why,
    );
  }

  /**
   * Reads the whole feed from the start. A server restored from a backup or
   * reset starts its feed over without deletes for the rows it lost, so a
   * saved cursor never sees them go. Synced rows the feed no longer has leave
   * this device but wait as conflicts; ones edited here are sent again.
   */
  private async fullCheck(link: SyncLinkInfo): Promise<void> {
    const types = link.knownTypes.filter(
      (type) => !link.disabledTypes.includes(type),
    );
    if (types.length === 0) return;
    this.retryTypes.clear();
    const { changes, cursor, unread, restoredTo, whole } =
      await this.fetchChanges(link, 0, types);
    await this.apply(link, changes, { full: true, restoredTo });
    await this.updateLink({ cursor });
    if (!whole) return;

    const seen = new Set(
      changes.map((c) => this.host.replica.records.key(c.entityType, c.syncId)),
    );
    const { replica, entities } = this.host;
    const userId = link.userId;
    const resolvers = replica.resolvers(userId);
    let removed = 0;
    for (const record of (await replica.records.list(userId)).values()) {
      if (!types.includes(record.entityType)) continue;
      // A type the server stopped listing keeps its rows, like a normal pull.
      if (this.serverTypes && !this.serverTypes.has(record.entityType))
        continue;
      // Rows the server could not read are missing too, but not gone.
      if (unread.has(record.entityType)) continue;
      if (record.deleted || record.revision <= 0) continue;
      if (seen.has(replica.records.key(record.entityType, record.syncId)))
        continue;
      const entity = entities.get(record.entityType);
      if (!entity) continue;
      await this.nextRow();
      const local = await replica
        .loadRow(record.entityType, userId, record.syncId, resolvers)
        .catch(() => null);
      if (local && !entity.readOnly && record.hash !== local.hash) {
        // Edited here and not sent yet: create it on the server again.
        await replica.records.put(userId, record.entityType, record.syncId, {
          revision: 0,
          hash: record.hash,
          deleted: false,
        });
        continue;
      }
      try {
        if (local && !entity.readOnly) {
          await replica.conflicts.save(
            userId,
            record.entityType,
            record.syncId,
            local.wire,
            0,
          );
        }
        await replica.deleteRow(record.entityType, userId, record.syncId);
      } catch (error) {
        await this.rowFailed(userId, record, error);
        continue;
      }
      await replica.records.put(userId, record.entityType, record.syncId, {
        revision: record.revision,
        hash: null,
        deleted: true,
      });
      removed++;
    }
    if (removed) {
      this.log.warn("Dropped rows the server no longer has", { removed });
    }
  }

  /** Pulls every row of types this device has not pulled before. */
  private async backfill(link: SyncLinkInfo): Promise<void> {
    if (!this.serverTypes) {
      // Only the entity types are wanted, so a one-row page is enough.
      this.learnTypes(
        await this.host.http.json<ChangesPage>(
          link,
          `/sync/v2/changes?cursor=${link.cursor}&limit=1`,
          { timeoutMs: 120_000 },
        ),
      );
    }
    const fresh = this.host.entities
      .list()
      .map((entity) => entity.type)
      .filter(
        (type) =>
          !link.knownTypes.includes(type) &&
          !link.disabledTypes.includes(type) &&
          this.serverTypes?.has(type),
      );
    if (fresh.length === 0) return;

    const { changes, cursor } = await this.fetchChanges(link, 0, fresh);
    await this.apply(link, changes, { adopt: true });
    const current = (await this.getLink())!;
    await this.updateLink({
      knownTypes: [...new Set([...current.knownTypes, ...fresh])],
      // On a first pass the backfill is the whole pull, so it sets the cursor.
      ...(link.knownTypes.length === 0 ? { cursor } : {}),
    });
  }

  /** Writes pulled changes. */
  private async apply(
    link: SyncLinkInfo,
    changes: RemoteChange[],
    {
      adopt = false,
      full = false,
      restoredTo = null,
    }: {
      /** A first pull of a type, whose local rows never synced. */
      adopt?: boolean;
      /** The server's feed wins even with a lower revision, after a restore. */
      full?: boolean;
      restoredTo?: number | null;
    },
  ): Promise<void> {
    if (changes.length === 0) return;
    const userId = link.userId;
    const { replica, entities } = this.host;
    const records = await replica.records.list(userId);
    const resolvers = replica.resolvers(userId);

    const sorted = await this.sortChanges(changes);
    for (const [index, change] of sorted.entries()) {
      await this.nextRow();
      this.progress("syncGetting", index, sorted.length);
      const entity = entities.get(change.entityType);
      if (!entity) continue;
      const key = replica.records.key(change.entityType, change.syncId);
      const record = records.get(key);
      if (record && isAppliedHere(record, change, full)) continue;

      try {
        const lostThere =
          !!record &&
          !this.justSent.has(key) &&
          record.revision > Math.min(change.revision, restoredTo ?? Infinity);
        if (!entity.readOnly) {
          await this.keepOurs(userId, change, change, {
            resolvers,
            synced: record,
            lostThere,
            // A record at revision 0 only holds an error.
            meeting: record?.revision ? "synced" : adopt ? "first" : "unseen",
          });
        }
        if (change.deleted) {
          await replica.deleteRow(change.entityType, userId, change.syncId);
          await replica.records.put(userId, change.entityType, change.syncId, {
            revision: change.revision,
            hash: null,
            deleted: true,
          });
          continue;
        }
        if (lostThere && record.deleted) {
          await this.wentBack(userId, change, record.revision);
        }
        await replica.writeRow(
          change.entityType,
          userId,
          { ...(change.row ?? {}), syncId: change.syncId },
          resolvers,
        );
        await this.recordApplied(entity, userId, change, resolvers);
      } catch (error) {
        await this.rowFailed(userId, change, error);
      }
    }
  }

  /**
   * The server went back to before what was deleted here, so its row does not
   * have all of it. Without a hash the copy in the trash counts as an edit.
   */
  private async wentBack(
    userId: string,
    { entityType, syncId }: { entityType: string; syncId: string },
    revision: number,
  ): Promise<void> {
    await this.host.replica.records.put(userId, entityType, syncId, {
      revision,
      hash: null,
      deleted: false,
    });
  }

  private async recordApplied(
    entity: SyncEntityInfo,
    userId: string,
    change: RemoteChange,
    resolvers: unknown,
  ): Promise<void> {
    const { replica } = this.host;
    const written = entity.readOnly
      ? null
      : ((
          await replica.loadRow(
            change.entityType,
            userId,
            change.syncId,
            resolvers,
          )
        )?.hash ?? NOT_HERE_HASH);
    await replica.records.put(userId, change.entityType, change.syncId, {
      revision: change.revision,
      hash: written,
      deleted: false,
    });
  }

  /** Saves this device's version of a row the server's is about to replace. */
  private async keepOurs(
    userId: string,
    { entityType, syncId }: { entityType: string; syncId: string },
    theirs: { row: SyncRow | null; revision: number },
    about: {
      resolvers: unknown;
      /** The record of the last sync, when an unchanged row needs no keeping. */
      synced?: SyncRecordInfo;
      /** The server went back to before the version this device last got. */
      lostThere?: boolean;
      meeting?: Meeting;
    },
  ): Promise<void> {
    const { replica } = this.host;
    const ours = await replica
      .loadRow(entityType, userId, syncId, about.resolvers)
      .catch(() => null);
    if (!ours) return;
    const { synced, lostThere, meeting = "synced" } = about;
    const unchanged = synced && !synced.deleted && synced.hash === ours.hash;
    if (unchanged && !lostThere) return;
    if (theirs.row) {
      const loses = this.host.losesOurs
        ? this.host.losesOurs(entityType, ours.wire, theirs.row, meeting)
        : meeting !== "first";
      if (!loses) return;
    }
    await replica.conflicts.save(
      userId,
      entityType,
      syncId,
      ours.wire,
      theirs.revision,
    );
  }

  private openEvents(link: SyncLinkInfo): void {
    const key = `${link.serverUrl}|${link.sessionToken}`;
    if (this.events && this.eventsFor === key) return;
    this.closeEvents();
    const controller = new AbortController();
    this.events = controller;
    this.eventsFor = key;
    void this.watchChanges(link, controller);
  }

  private closeEvents(): void {
    this.events?.abort();
    this.events = null;
    this.eventsFor = null;
  }

  private async watchChanges(
    link: SyncLinkInfo,
    controller: AbortController,
  ): Promise<void> {
    try {
      const response = await this.host.http.fetch(link, "/sync/v2/events", {
        signal: controller.signal,
      });
      if (!response.ok || !response.body)
        throw new Error(`HTTP ${response.status}`);
      const decoder = new TextDecoder();
      let buffer = "";
      for await (const chunk of response.body) {
        buffer += decoder.decode(chunk as Uint8Array, { stream: true });
        let index;
        while ((index = buffer.indexOf("\n\n")) >= 0) {
          const block = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          if (/^event: change$/m.test(block)) this.request(500);
        }
      }
    } catch {
      // Dropped or refused: the safety interval still syncs, and the next
      // successful pass reopens the stream.
    }
    if (this.events === controller) {
      this.events = null;
      this.eventsFor = null;
      if (!controller.signal.aborted) {
        setTimeout(() => this.request(0), 30_000).unref?.();
      }
    }
  }
}
