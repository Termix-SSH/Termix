import { createHash, randomUUID } from "node:crypto";
import { and, eq, lt } from "drizzle-orm";
import type { FeatureContext, FeatureTable } from "../types.js";
import { ExpiringMap } from "../../utils/expiring-map.js";
import type { SSHSession } from "./session.js";
import { addRange, parseRanges, type Ranges } from "./upload-ranges.js";
import type { UploadRow } from "./tables.js";

export interface OpenUpload {
  id: string;
  userId: string;
  hostKey: string;
  directory: string;
  name: string;
  part: string;
  target: string;
  size: number;
  modified: number;
  fingerprint: string;
  received: Ranges;
  createdAt: number;
  updatedAt: number;
}

export interface UploadFile {
  directory: string;
  name: string;
  size: number;
  modified: number;
  fingerprint: string;
}

/** Which place a part file is in: the saved host, its address and login. */
export function hostKeyOf(session: SSHSession): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        session.hostId ?? null,
        session.ip ?? "",
        session.port ?? 22,
        session.username ?? "",
      ]),
    )
    .digest("hex");
}

/**
 * Unfinished browser uploads. The database keeps what the host confirmed, so
 * a restart loses nothing. Who may write right now is only kept in memory:
 * the window that asked last holds the lease.
 */
export class UploadStore {
  private readonly leases = new Map<string, string>();
  private readonly live = new Map<string, OpenUpload>();
  /** Complete uploads, so asking twice to finish one is no error. */
  private readonly finished = new ExpiringMap<string>(60 * 60_000, 1000);
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(
    private readonly ctx: FeatureContext,
    private readonly table: FeatureTable<UploadRow>,
  ) {}

  /** Runs one at a time per key, so two windows can't start the same file. */
  async serial<T>(key: string, work: () => Promise<T>): Promise<T> {
    const before = this.queues.get(key) ?? Promise.resolve();
    const mine = before.then(work, work);
    const settled = mine.catch(() => {});
    this.queues.set(key, settled);
    try {
      return await mine;
    } finally {
      if (this.queues.get(key) === settled) this.queues.delete(key);
    }
  }

  private read(row: UploadRow): OpenUpload {
    const known = this.live.get(row.id);
    if (known) return known;
    // Postgres hands 64 bit numbers over as text.
    const size = Number(row.size);
    return {
      id: row.id,
      userId: row.userId,
      hostKey: row.hostKey,
      directory: row.directory,
      name: row.name,
      part: row.partPath,
      target: row.targetPath,
      size,
      modified: Number(row.modified),
      fingerprint: row.fingerprint,
      received: parseRanges(row.received, size),
      createdAt: Number(row.createdAt),
      updatedAt: Number(row.updatedAt),
    };
  }

  /** Null for an id that is not there or belongs to someone else. */
  async get(userId: string, id: string): Promise<OpenUpload | null> {
    const known = this.live.get(id);
    if (known) return known.userId === userId ? known : null;
    const [row] = await this.ctx.db
      .client()
      .select()
      .from(this.table)
      .where(and(eq(this.table.id, id), eq(this.table.userId, userId)));
    return row ? this.read(row as UploadRow) : null;
  }

  async list(userId: string, hostKey: string): Promise<OpenUpload[]> {
    const rows = await this.ctx.db
      .client()
      .select()
      .from(this.table)
      .where(
        and(eq(this.table.userId, userId), eq(this.table.hostKey, hostKey)),
      );
    return (rows as UploadRow[])
      .map((row) => this.read(row))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async add(
    userId: string,
    hostKey: string,
    file: UploadFile,
    place: { part: string; target: string },
  ): Promise<OpenUpload> {
    const now = Date.now();
    const upload: OpenUpload = {
      id: randomUUID(),
      userId,
      hostKey,
      ...file,
      ...place,
      received: [],
      createdAt: now,
      updatedAt: now,
    };
    await this.ctx.db
      .client()
      .insert(this.table)
      .values({
        id: upload.id,
        userId,
        hostKey,
        directory: file.directory,
        name: file.name,
        partPath: place.part,
        targetPath: place.target,
        size: file.size,
        modified: file.modified,
        fingerprint: file.fingerprint,
        received: "[]",
        createdAt: now,
        updatedAt: now,
      } as never);
    return upload;
  }

  /** Makes this window the only one that may write. */
  lease(upload: OpenUpload): string {
    const lease = randomUUID();
    this.live.set(upload.id, upload);
    this.leases.set(upload.id, lease);
    return lease;
  }

  /** "gone" after a restart: ask where to go on. "taken": another window. */
  checkLease(id: string, lease: string): "ok" | "gone" | "taken" {
    const held = this.leases.get(id);
    if (!held) return "gone";
    return held === lease ? "ok" : "taken";
  }

  async confirm(upload: OpenUpload, start: number, end: number): Promise<void> {
    upload.received = addRange(upload.received, start, end);
    await this.save(upload);
  }

  async reset(upload: OpenUpload): Promise<void> {
    upload.received = [];
    await this.save(upload);
  }

  /** Someone goes on with it, so it is not left behind. */
  touch(upload: OpenUpload): Promise<void> {
    return this.save(upload);
  }

  private async save(upload: OpenUpload): Promise<void> {
    upload.updatedAt = Date.now();
    await this.ctx.db
      .client()
      .update(this.table)
      .set({
        received: JSON.stringify(upload.received),
        updatedAt: upload.updatedAt,
      } as never)
      .where(eq(this.table.id, upload.id));
  }

  async complete(upload: OpenUpload, path: string): Promise<void> {
    this.finished.set(`${upload.userId}:${upload.id}`, path);
    await this.remove(upload.id);
  }

  /** Where an upload of theirs went, when it is complete already. */
  finishedPath(userId: string, id: string): string | undefined {
    return this.finished.get(`${userId}:${id}`);
  }

  async remove(id: string): Promise<void> {
    this.live.delete(id);
    this.leases.delete(id);
    await this.ctx.db.client().delete(this.table).where(eq(this.table.id, id));
  }

  /** The user's rows are going away with their other data. */
  forgetUser(userId: string): void {
    for (const [id, upload] of this.live) {
      if (upload.userId !== userId) continue;
      this.live.delete(id);
      this.leases.delete(id);
    }
  }

  /** Uploads nobody touched since `before`. */
  async stale(before: number): Promise<OpenUpload[]> {
    const rows = await this.ctx.db
      .client()
      .select()
      .from(this.table)
      .where(lt(this.table.updatedAt, before));
    return (rows as UploadRow[]).map((row) => this.read(row));
  }
}
