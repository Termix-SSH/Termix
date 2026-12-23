/** The copy of a server backup in a bucket, and how many stay there. */

import fs from "node:fs";
import { databaseLogger } from "../logging/logger.js";
import { S3Error, type S3Client } from "../network/s3/client.js";
import { getErrorMessage } from "../utils/error-message.js";

/**
 * The names this server made. Another server (or a restored copy of this one)
 * has another id, so its backups in the same folder are left alone.
 */
const ownName = (id: string) =>
  new RegExp(`^termix-[\\w.-]*-(\\d{8}-\\d{6})-${id}\\.tmxbackup$`);

export async function pruneBucket(
  client: S3Client,
  prefix: string,
  id: string,
  keep: number,
): Promise<number> {
  const pattern = ownName(id);
  const ours = (await client.list(`${prefix}termix-`))
    .map(({ key }) => ({ key, time: pattern.exec(key.slice(prefix.length)) }))
    .filter((found) => found.time)
    .sort((a, b) => b.time![1].localeCompare(a.time![1]));
  const old = ours.slice(keep);
  for (const { key } of old) await client.remove(key);
  return old.length;
}

export async function copyToBucket(options: {
  client: S3Client;
  prefix: string;
  name: string;
  file: string;
  id: string;
  keep: number;
  signal?: AbortSignal;
  onProgress?: (percent: number) => void;
}): Promise<void> {
  const { client, prefix, name, file, signal } = options;
  const { size } = await fs.promises.stat(file);
  const key = `${prefix}${name}`;
  await client.uploadFile(key, file, {
    signal,
    onProgress: (sent) =>
      options.onProgress?.(Math.floor((sent / Math.max(1, size)) * 100)),
  });
  if ((await client.size(key)) !== size) {
    throw new S3Error("refused", 0, "SizeMismatch");
  }
  // A key that may not delete is a fine way to keep backups safe, so this
  // alone does not fail the run.
  try {
    await pruneBucket(client, prefix, options.id, options.keep);
  } catch (error) {
    databaseLogger.warn("Old backups stayed in the bucket", {
      operation: "server_backup_prune",
      error: getErrorMessage(error),
    });
  }
}
