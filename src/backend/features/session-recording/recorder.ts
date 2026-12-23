import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { sealForPlugin, unsealForPlugin } from "../../plugins/plugin-seal.js";
import type { FeatureLog } from "../types.js";
import { newRecordingKey } from "./crypto.js";
import { manifest } from "./manifest.js";
import { adminSetting } from "./policy.js";
import type { RecordingRepository, RecordingRow } from "./repository.js";
import { locate, recordingFolder, safeSegment } from "./storage.js";
import {
  RecordingError,
  RecordingFile,
  type CutShort,
  type WriterIo,
} from "./writer.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const SWEEP_MS = 60 * 60 * 1000;
const DEFAULT_RETENTION_DAYS = 30;
const BYTES_PER_MB = 1024 * 1024;

export interface RecordingSubject {
  /** Null for a local terminal, a serial port or a quick connect. */
  hostId: number | null;
  /** What was connected to, kept when the host is gone. */
  target: string;
  userId: string;
  protocol: string;
}

export interface RecordingEnd {
  terminatedByOwner?: boolean;
  terminationReason?: string | null;
  cutShort?: CutShort | null;
}

export interface LiveRecording {
  readonly id: number;
  /** Never waits and never throws. */
  write: (data: string) => void;
  /** Resolves once what was written is on disk. */
  settled: () => Promise<void>;
  /** Ends it. A second call does nothing. */
  finish: (end?: RecordingEnd) => Promise<void>;
  /** Nothing worth keeping was recorded. */
  discard: () => Promise<void>;
}

export type Recorder = ReturnType<typeof createRecorder>;

export async function unwrapKey(
  wrappedKey: string | null,
): Promise<Buffer | null> {
  if (!wrappedKey) return null;
  const raw = await unsealForPlugin(manifest.id, wrappedKey);
  if (!raw) throw new Error("The recording key can't be read");
  return Buffer.from(raw, "base64");
}

const secondsBetween = (from: string, to: Date) =>
  Math.max(0, Math.floor((to.getTime() - Date.parse(from)) / 1000)) || 0;

/** Writes recordings, and removes the ones past the admin's limits. */
export function createRecorder(deps: {
  log: FeatureLog;
  repository: RecordingRepository;
  io?: Partial<WriterIo>;
  maxWaiting?: number;
}) {
  const { log, repository } = deps;
  const live = new Map<number, (end: RecordingEnd) => Promise<void>>();

  async function newKey() {
    if ((await adminSetting<boolean>("encryptRecordings")) === false) {
      return { key: null, wrappedKey: null };
    }
    const key = newRecordingKey();
    return {
      key,
      wrappedKey: await sealForPlugin(manifest.id, key.toString("base64")),
    };
  }

  /**
   * Starts a recording. Throws a RecordingError when it can't be written.
   * onCut runs once when it ends early on its own.
   */
  async function open(
    subject: RecordingSubject & {
      format: "asciicast" | "guacamole";
      startedAt?: number;
    },
    onCut: (reason: CutShort) => void,
  ): Promise<LiveRecording> {
    const startedAt = new Date(subject.startedAt ?? Date.now()).toISOString();
    const asciicast = subject.format === "asciicast";
    const { key, wrappedKey } = await newKey();
    const file = path.join(
      await recordingFolder(),
      asciicast ? "session_logs" : "session_recordings",
      safeSegment(subject.userId),
      `${randomUUID()}.${asciicast ? "cast" : "guac"}`,
    );

    let ending: Promise<void> | null = null;
    let id = 0;
    const end = (summary?: RecordingEnd) => (ending ??= close(summary));
    const close = async (summary: RecordingEnd = {}) => {
      const { sha256, size } = await writer.close();
      const now = new Date();
      try {
        await repository.update(id, {
          endedAt: now.toISOString(),
          duration: secondsBetween(startedAt, now),
          terminatedByOwner: summary.terminatedByOwner ?? false,
          terminationReason: summary.terminationReason ?? null,
          cutShort: writer.failure ?? summary.cutShort ?? null,
          sizeBytes: size,
          sha256,
        });
      } catch (error) {
        log.error("Could not save the end of a session recording", error);
      }
      live.delete(id);
      void enforceSize().catch((error) =>
        log.error("Could not check the size of the recordings", error),
      );
    };

    const writer = await RecordingFile.create({
      path: file,
      key,
      io: deps.io,
      maxWaiting: deps.maxWaiting,
      onFail: (reason) => {
        log.warn(`Session recording ${id} was cut short: ${reason}`);
        // After this turn, since close() waits for the write that failed.
        setImmediate(() => void end());
        onCut(reason);
      },
    });
    try {
      id = await repository.create({
        hostId: subject.hostId,
        userId: subject.userId,
        target: subject.target,
        protocol: subject.protocol,
        format: subject.format,
        startedAt,
        recordingPath: file,
        wrappedKey,
      });
    } catch (error) {
      ending = Promise.resolve();
      await writer.close();
      await fs.unlink(file).catch(() => {});
      log.error("Could not save a session recording", error);
      throw new RecordingError("failed");
    }
    live.set(id, end);

    return {
      get id() {
        return id;
      },
      write: (data) => writer.write(data),
      settled: () => writer.settled(),
      finish: end,
      discard: () =>
        (ending ??= (async () => {
          await writer.close();
          await fs.unlink(file).catch(() => {});
          await repository.remove(id);
          live.delete(id);
        })()),
    };
  }

  /**
   * Copies a finished recording guacd wrote into the recordings folder,
   * encrypted when that is on, and removes guacd's copy.
   */
  async function importFile(
    subject: RecordingSubject & { startedAt: string; endedAt?: string },
    source: string,
    end: RecordingEnd = {},
  ): Promise<number> {
    let cut: CutShort | null = null;
    const recording = await open(
      {
        ...subject,
        format: "guacamole",
        startedAt: Date.parse(subject.startedAt),
      },
      (reason) => {
        cut = reason;
      },
    );
    const handle = await fs.open(source, "r");
    try {
      const decoder = new TextDecoder();
      const buffer = Buffer.alloc(BYTES_PER_MB);
      for (;;) {
        const { bytesRead } = await handle.read(buffer, 0, buffer.length);
        if (bytesRead === 0 || cut) break;
        recording.write(
          decoder.decode(buffer.subarray(0, bytesRead), { stream: true }),
        );
        await recording.settled();
      }
    } finally {
      await handle.close();
    }
    await recording.finish(end);
    const endedAt = subject.endedAt ?? new Date().toISOString();
    await repository.update(recording.id, {
      endedAt,
      duration: secondsBetween(subject.startedAt, new Date(endedAt)),
    });
    if (!cut) await fs.rm(source, { force: true }).catch(() => {});
    return recording.id;
  }

  /** Deletes the file, then the row. The row stays when the file does. */
  async function remove(
    row: Pick<RecordingRow, "id" | "recordingPath">,
  ): Promise<boolean> {
    const file = await locate(row.recordingPath);
    if (file) {
      try {
        await fs.unlink(file);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          log.warn(`Could not delete the file of recording ${row.id}`);
          return false;
        }
      }
    }
    await repository.remove(row.id);
    return true;
  }

  async function sizeOf(row: RecordingRow): Promise<number> {
    if (typeof row.sizeBytes === "number") return row.sizeBytes;
    const file = await locate(row.recordingPath);
    return file ? ((await fs.stat(file).catch(() => null))?.size ?? 0) : 0;
  }

  /** Removes recordings older than the age limit. */
  async function enforceAge(): Promise<number> {
    const saved = Number(await adminSetting<number>("retentionDays"));
    const days = saved >= 1 && saved <= 3650 ? saved : DEFAULT_RETENTION_DAYS;
    const cutoff = new Date(Date.now() - days * DAY_MS).toISOString();
    let removed = 0;
    for (const row of await repository.startedBefore(cutoff)) {
      if (!live.has(row.id) && (await remove(row))) removed++;
    }
    return removed;
  }

  let sizing: Promise<number> | null = null;

  /** Removes the oldest until all of them fit. The newest one always stays. */
  function enforceSize(): Promise<number> {
    sizing ??= (async () => {
      const limit =
        Number(await adminSetting<number>("maxTotalSizeMb")) * BYTES_PER_MB;
      if (!(limit > 0)) return 0;
      const rows = await repository.finished();
      const sizes = await Promise.all(rows.map(sizeOf));
      let total = sizes.reduce((sum, size) => sum + size, 0);
      let removed = 0;
      for (let i = 0; i < rows.length - 1 && total > limit; i++) {
        if (rows[i].hold || !(await remove(rows[i]))) continue;
        total -= sizes[i];
        removed++;
      }
      return removed;
    })().finally(() => {
      sizing = null;
    });
    return sizing;
  }

  async function sweep(): Promise<void> {
    try {
      const removed = (await enforceAge()) + (await enforceSize());
      if (removed > 0) log.info(`Removed ${removed} old session recording(s)`);
    } catch (error) {
      log.error("Could not remove old session recordings", error);
    }
  }

  /** Marks what a crash left open as cut short, with what reached the disk. */
  async function recover(): Promise<void> {
    for (const row of await repository.unfinished()) {
      if (live.has(row.id)) continue;
      const file = await locate(row.recordingPath);
      const stat = file ? await fs.stat(file).catch(() => null) : null;
      const endedAt = stat?.mtime ?? new Date(row.startedAt);
      await repository.update(row.id, {
        endedAt: endedAt.toISOString(),
        duration: secondsBetween(row.startedAt, endedAt),
        sizeBytes: stat?.size ?? 0,
        cutShort: "stopped" satisfies CutShort,
      });
    }
  }

  return {
    open,
    importFile,
    remove,
    sweep,
    recover,
    isLive: (id: number) => live.has(id),
    startSweeping(): () => void {
      const timer = setInterval(() => void sweep(), SWEEP_MS);
      timer.unref();
      return () => clearInterval(timer);
    },
    /** Termix stops: what is running ends here, marked as cut short. */
    async stopAll(): Promise<void> {
      await Promise.all(
        [...live.values()].map((end) => end({ cutShort: "stopped" })),
      );
    },
  };
}

/** The recorder while the feature runs, for the features that record. */
let running: Recorder | null = null;

export function setRunningRecorder(recorder: Recorder | null): void {
  running = recorder;
}

export function runningRecorder(): Recorder | null {
  return running;
}

/** Starts a recording, or throws a RecordingError. */
export function startRecording(
  ...args: Parameters<Recorder["open"]>
): Promise<LiveRecording> {
  if (!running) return Promise.reject(new RecordingError("failed"));
  return running.open(...args);
}
