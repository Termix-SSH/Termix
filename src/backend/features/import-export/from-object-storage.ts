/**
 * Bucket backups used a login saved by the Object Storage plugin. Core talks
 * to the bucket itself now, so the login is copied to the backup setup once.
 */

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { sql } from "drizzle-orm";
import { resolveDatabaseDialect } from "../../database/db/dialect.js";
import { query, rawDb } from "../../database/raw-query.js";
import { createCurrentSettingsRepository } from "../../database/repositories/factory.js";
import {
  privateBackupHosts,
  PRIVATE_HOSTS_KEY,
} from "../../network/s3/destination.js";
import { isBlockedAddress } from "../../network/safe-outbound-fetch.js";
import { unsealForPlugin } from "../../plugins/plugin-seal.js";
import { PermissionManager } from "../../rbac/permission-manager.js";

export interface OldLogin {
  endpoint: string;
  region: string;
  pathStyle: boolean;
  ca: string | null;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
}

/**
 * The login with this id, when the user was allowed to write with it. Null
 * when it is gone, can not be opened or the user may not.
 */
export async function readOldLogin(
  accountId: number,
  userId: string,
): Promise<OldLogin | null> {
  if (
    !(await PermissionManager.getInstance().hasPermission(
      userId,
      "object-storage.edit", // plugin-id-ok: the permission the old backup needed
    ))
  ) {
    return null;
  }
  try {
    const [row] = await query(
      await rawDb(),
      resolveDatabaseDialect(),
      sql`SELECT endpoint, region, path_style, credentials, ca FROM p_object_storage_accounts WHERE id = ${accountId}`,
    );
    if (!row) return null;
    const opened = await unsealForPlugin(
      "object-storage", // plugin-id-ok: the plugin that sealed it
      row.credentials,
    );
    const keys = JSON.parse(opened ?? "null");
    if (!keys?.accessKeyId || !keys.secretAccessKey) return null;
    return {
      endpoint: String(row.endpoint),
      region: String(row.region),
      pathStyle: !!row.path_style,
      ca: row.ca ? String(row.ca) : null,
      accessKeyId: keys.accessKeyId,
      secretAccessKey: keys.secretAccessKey,
      ...(keys.sessionToken && { sessionToken: keys.sessionToken }),
    };
  } catch {
    // The plugin was never installed, so there is no table.
    return null;
  }
}

async function isPrivate(host: string): Promise<boolean> {
  if (isIP(host)) return isBlockedAddress(host);
  try {
    const answers = await lookup(host, { all: true });
    return answers.some(({ address }) => isBlockedAddress(address));
  } catch {
    return false;
  }
}

/**
 * The plugin reached its own endpoint wherever it was, so a private one stays
 * reachable. Returns the host when it was added to the allowed list.
 */
export async function keepReachable(endpoint: string): Promise<string | null> {
  let host: string;
  try {
    host = new URL(endpoint).hostname.replace(/^\[|\]$/g, "").toLowerCase();
  } catch {
    return null;
  }
  const listed = await privateBackupHosts();
  if (listed.includes(host) || !(await isPrivate(host))) return null;
  await createCurrentSettingsRepository().set(
    PRIVATE_HOSTS_KEY,
    JSON.stringify([...listed, host]),
  );
  return host;
}
