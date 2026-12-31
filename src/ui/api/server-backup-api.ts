import { isAxiosError, type AxiosProgressEvent } from "axios";
import { ApiError, authApi, getBackendUrl } from "@/api/client";
import { desktopBridge } from "@/lib/desktop-bridge";

export interface ServerBackup {
  name: string;
  size: number;
  createdAt: string;
}

export type DatabaseType = "sqlite" | "postgres" | "mysql";

export interface ServerBackupState {
  /** The desktop app can not use another type. */
  database: { type: DatabaseType; canMove: boolean };
  backups: ServerBackup[];
  /** Bytes before packing. */
  size: { data: number; recordings: number };
  /** Names of keys that come from the environment or a key file. */
  outsideKeys: string[];
  freeBytes: number;
  running: boolean;
  folder: string;
  schedule: BackupSchedule;
  nextRunAt: string | null;
  history: BackupRun[];
}

export interface BackupBucket {
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  pathStyle: boolean;
  accessKeyId: string;
  ca: string | null;
}

export interface BackupSchedule {
  schedule: "off" | "daily" | "weekly";
  hour: number;
  zone: string | null;
  keep: number;
  recordings: boolean;
  outsideKeys: boolean;
  hasPassphrase: boolean;
  s3: BackupBucket | null;
}

export interface NewBackupSchedule extends Omit<
  BackupSchedule,
  "hasPassphrase" | "s3" | "zone"
> {
  zone: string;
  /** Left out keeps the saved one */
  passphrase?: string;
  /** Left out keeps the saved one */
  s3?: (BackupBucket & { secretAccessKey?: string }) | null;
  currentPassword?: string;
}

export interface BackupRun {
  at: string;
  trigger: "now" | "schedule";
  name: string | null;
  size: number | null;
  ok: boolean;
  problem: string | null;
  copy: "ok" | "failed" | null;
}

export interface NewServerBackup {
  passphrase: string;
  currentPassword?: string;
  recordings: boolean;
  outsideKeys: boolean;
}

export type RestoreStep =
  "idle" | "checking" | "restoring" | "restarting" | "failed";

export type RestoreState =
  | { available: false }
  | {
      available: true;
      step: RestoreStep;
      percent: number;
      code: string | null;
      /** A restored server that did not start, so the old one came back. */
      undone: { createdAt: string; version: string } | null;
    };

/** A refusal, with what was wrong about a bucket. */
export class BackupError extends ApiError {
  constructor(
    message: string,
    status?: number,
    code?: string,
    readonly problem?: string,
  ) {
    super(message, status, code);
  }
}

/** Keeps the server's code, which says what to tell the person. */
async function ask<T>(work: Promise<{ data: T }>): Promise<T> {
  try {
    return (await work).data;
  } catch (error) {
    if (!isAxiosError(error)) throw error;
    const body = error.response?.data as
      { error?: string; code?: string; problem?: string } | undefined;
    throw new BackupError(
      body?.error ?? error.message,
      error.response?.status,
      body?.code,
      body?.problem,
    );
  }
}

export const getServerBackups = () =>
  ask(authApi.get<ServerBackupState>("/server-backup"));

export const startServerBackup = (input: NewServerBackup) =>
  ask(
    authApi.post<{ name: string; jobId: string }>("/server-backup", input, {
      timeout: 120_000,
    }),
  );

export const saveBackupSchedule = (input: NewBackupSchedule) =>
  ask(
    authApi.put<{ schedule: BackupSchedule; nextRunAt: string | null }>(
      "/server-backup/schedule",
      input,
      { timeout: 120_000 },
    ),
  );

/** A backup with the saved passphrase and bucket. */
export const runServerBackup = (currentPassword?: string) =>
  ask(
    authApi.post<{ name: string; jobId: string }>(
      "/server-backup/run",
      currentPassword ? { currentPassword } : {},
      { timeout: 120_000 },
    ),
  );

export const deleteServerBackup = (name: string) =>
  ask(authApi.delete<void>(`/server-backup/${encodeURIComponent(name)}`));

/** The browser saves the file itself, so it never sits in memory. */
export async function downloadServerBackup(name: string): Promise<void> {
  const { ticket } = await ask(
    authApi.post<{ ticket: string }>(
      `/server-backup/${encodeURIComponent(name)}/download`,
    ),
  );
  const url = getBackendUrl(
    `/server-backup/download?ticket=${encodeURIComponent(ticket)}`,
  );
  const desktop = desktopBridge()?.downloadUrl;
  if (typeof desktop === "function") {
    if (!(await desktop(url))) throw new Error("Download not available");
    return;
  }
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
}

/** Asked over and over while the server restarts, so a miss is no news. */
export const getRestoreState = () =>
  ask(
    authApi.get<RestoreState>("/server-backup/restore", {
      timeout: 10_000,
      __silentRetry: true,
    } as object),
  );

export const startRestoreUpload = (size: number) =>
  ask(
    authApi.post<{ id: string; partBytes: number }>(
      "/server-backup/restore/upload",
      { size },
    ),
  );

export const sendRestorePart = (
  id: string,
  offset: number,
  part: Blob,
  options: { signal?: AbortSignal; onSent?: (bytes: number) => void } = {},
) =>
  ask(
    authApi.put<{ received: number }>(
      `/server-backup/restore/upload/${id}?offset=${offset}`,
      part,
      {
        headers: { "Content-Type": "application/octet-stream" },
        timeout: 0,
        signal: options.signal,
        onUploadProgress: (event: AxiosProgressEvent) =>
          options.onSent?.(event.loaded),
      },
    ),
  );

export const startServerRestore = (input: {
  id: string;
  passphrase: string;
  encryptionKey?: string;
}) => ask(authApi.post<{ started: true }>("/server-backup/restore", input));
