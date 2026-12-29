import {
  promisifySftpLstat,
  promisifySftpMkdir,
  promisifySftpReaddir,
  promisifySftpStat,
  promisifySftpUnlink,
  promisifySftpRmdir,
} from "./sftp-promisify.js";
import { saveOverSftp } from "./save-file.js";
import type { FeatureContext } from "../types.js";

const DEFAULT_DIR_MODE = 0o755;
/** Read into memory, so there has to be an end. */
const MAX_READ_BYTES = 256 * 1024 * 1024;

/** What other plugins get from ctx.services.get("files.sftp", {userId}). */
export interface FilesService {
  list: (
    hostId: number,
    path: string,
  ) => Promise<
    Array<{ name: string; type: "file" | "directory" | "link"; size?: number }>
  >;
  read: (hostId: number, path: string, maxBytes?: number) => Promise<string>;
  write: (hostId: number, path: string, content: string) => Promise<void>;
  stat: (
    hostId: number,
    path: string,
  ) => Promise<{ size: number; isDirectory: boolean; mtime: number }>;
  delete: (hostId: number, path: string) => Promise<void>;
  mkdir: (hostId: number, path: string) => Promise<void>;
}

/**
 * A short-lived SFTP connection for a service call, outside the browse
 * session map: a caller reaches this from any request the acting user makes,
 * not necessarily one that has an open file-manager tab.
 */
async function withServiceSftp<T>(
  ctx: FeatureContext,
  hostId: number,
  fn: (sftp: import("ssh2").SFTPWrapper) => Promise<T>,
): Promise<T> {
  return ctx.ssh.withConnection(
    hostId,
    {
      pool: "file-manager-service",
      purpose: "file-manager",
      profile: "session",
    },
    (client) =>
      new Promise<T>((resolve, reject) => {
        client.sftp(async (err, sftp) => {
          if (err) return reject(err);
          // Pending calls get the error themselves.
          sftp.on("error", () => {});
          sftp.on("close", () => reject(new Error("The connection was lost")));
          try {
            resolve(await fn(sftp));
          } catch (error) {
            reject(error);
          } finally {
            // The connection is shared and allows only so many channels.
            sftp.end();
          }
        });
      }),
  );
}

export function createFilesService(ctx: FeatureContext): FilesService {
  return {
    async list(hostId, path) {
      return withServiceSftp(ctx, hostId, async (sftp) => {
        const entries = await promisifySftpReaddir(sftp, path);
        return entries
          .filter((e) => e.filename !== "." && e.filename !== "..")
          .map((e) => ({
            name: e.filename,
            type: e.attrs.isDirectory()
              ? ("directory" as const)
              : e.attrs.isSymbolicLink()
                ? ("link" as const)
                : ("file" as const),
            size: e.attrs.isDirectory() ? undefined : e.attrs.size,
          }));
      });
    },

    async read(hostId, path, maxBytes = MAX_READ_BYTES) {
      return withServiceSftp(
        ctx,
        hostId,
        (sftp) =>
          new Promise<string>((resolve, reject) => {
            const chunks: Buffer[] = [];
            const stream = sftp.createReadStream(path, { end: maxBytes });
            stream.on("data", (chunk: Buffer) => chunks.push(chunk));
            stream.on("end", () => {
              const content = Buffer.concat(chunks);
              if (content.length > maxBytes) {
                reject(new Error(`File exceeds ${maxBytes} bytes`));
                return;
              }
              resolve(content.toString("utf8"));
            });
            stream.on("error", reject);
          }),
      );
    },

    async write(hostId, path, content) {
      await withServiceSftp(ctx, hostId, (sftp) =>
        saveOverSftp(sftp, path, Buffer.from(content, "utf8")),
      );
    },

    async stat(hostId, path) {
      return withServiceSftp(ctx, hostId, async (sftp) => {
        const stats = await promisifySftpStat(sftp, path);
        return {
          size: stats.size,
          isDirectory: stats.isDirectory(),
          mtime: stats.mtime,
        };
      });
    },

    async delete(hostId, path) {
      await withServiceSftp(ctx, hostId, async (sftp) => {
        // A link to a folder is removed itself.
        const stats = await promisifySftpLstat(sftp, path);
        if (stats.isDirectory()) {
          await promisifySftpRmdir(sftp, path);
        } else {
          await promisifySftpUnlink(sftp, path);
        }
      });
    },

    async mkdir(hostId, path) {
      await withServiceSftp(ctx, hostId, (sftp) =>
        promisifySftpMkdir(sftp, path, DEFAULT_DIR_MODE),
      );
    },
  };
}
