import type { Readable, Writable } from "node:stream";
import type { FeatureContext } from "../../types.js";

/** One row of a listing, in the shape the File Manager shows. */
export interface RemoteItem {
  name: string;
  type: "file" | "directory" | "link";
  size?: number;
  modified: string;
  modifiedTimestamp: number;
  permissions: string;
  owner: string;
  group: string;
  linkTarget?: string;
  path: string;
  executable: boolean;
}

/** A file system reached without SSH, like FTP, WebDAV or an SMB share. */
export interface RemoteFs {
  readonly closed: boolean;
  close(): void;
  /** The folder to open first. */
  home(): Promise<string>;
  list(dir: string): Promise<RemoteItem[]>;
  /** Writes the file into sink from byte start, and resolves when done. */
  downloadTo(sink: Writable, path: string, start: number): Promise<void>;
  /** Up to length bytes from start, without reading what comes before. */
  readRange(path: string, start: number, length: number): Promise<Uint8Array>;
  /** Size in bytes, or 0 when the server won't say. */
  size(path: string): Promise<number>;
  /**
   * A file that is there stays as it was until the new one is complete. With
   * overwrite off it fails with a RemoteTakenError instead.
   */
  uploadFrom(
    source: Readable,
    path: string,
    overwrite?: boolean,
  ): Promise<void>;
  /** Creates the folder and any missing parents. */
  mkdir(path: string): Promise<void>;
  /** Folders are removed with everything in them. */
  remove(path: string, isDirectory: boolean): Promise<void>;
  /** Never replaces what is at the new name. */
  rename(from: string, to: string): Promise<void>;
  /** A cheap call that fails when the connection is gone. */
  ping(): Promise<void>;
}

/** Where to connect and as whom. No username means no login. */
export interface RemoteLogin {
  /** What to dial. For Quick Connect the address that was checked. */
  host: string;
  username: string;
  password: string;
}

/** Everything the shared routes need to know about one protocol. */
export interface RemoteProtocol<S = unknown> {
  /** Route prefix and the id in manifest contributes.protocols. */
  id: string;
  /** Shown in messages, like "FTP connection not established". */
  label: string;
  readSettings(ctx: FeatureContext, hostId: number): Promise<S>;
  /**
   * Settings for a Quick Connect address that is never saved, from the
   * fields the user typed. serverName is the typed name, for TLS checks.
   */
  quickSettings(
    fields: Record<string, string>,
    port: number | null,
    serverName: string,
  ): S;
  port(settings: S): number;
  /** Connects and logs in. Runs in the worker, so S must be plain data. */
  open(login: RemoteLogin, settings: S): Promise<RemoteFs>;
}

/**
 * A session opened from something live instead of a saved host or an address,
 * like the files of a container.
 */
export interface SessionProtocol {
  id: string;
  label: string;
  /** From the quick.fields of a connect request. */
  openSession(
    fields: Record<string, string>,
  ): Promise<{ fs: RemoteFs; hostId: number }>;
}

export function joinPath(dir: string, name: string): string {
  return dir.endsWith("/") ? `${dir}${name}` : `${dir}/${name}`;
}

export function parentOf(path: string): string {
  const cut = path.lastIndexOf("/");
  return cut <= 0 ? "/" : path.slice(0, cut);
}

export function message(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}
