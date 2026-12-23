import { createHmac } from "node:crypto";
import { SystemCrypto } from "../crypto/system-crypto.js";
import {
  createCurrentCredentialRepository,
  createCurrentHostDefaultsRepository,
  createCurrentHostProtocolAuthRepository,
  createCurrentPluginSettingsRepository,
} from "../database/repositories/factory.js";
import { isRecord } from "../utils/values.js";

/**
 * What a record looked like when a form loaded it: one short keyed hash per
 * stored field. It is made from the stored row, so no write path can forget
 * to bump it. A secret is hashed as it is stored, encrypted.
 */
export type EditVersion = Record<string, string>;

/** Columns nobody edits in a form, or that only place a row in a list. */
const NOT_EDITED = new Set([
  "id",
  "userId",
  "syncId",
  "createdAt",
  "updatedAt",
  "sortOrder",
  "order",
  "usageCount",
  "lastUsed",
  "sharedSource",
  "hostKeyFingerprint",
  "hostKeyType",
  "hostKeyAlgorithm",
  "hostKeyFirstSeen",
  "hostKeyLastVerified",
  "hostKeyChangedCount",
  "hostKeyChangedAt",
  "hostKeyTrustedBy",
  "secretReminderSentAt",
  // Follow the fields themselves.
  "secretChangedAt",
  "defaultOverrides",
]);

let hashKey: Promise<Buffer> | null = null;

function versionKey(): Promise<Buffer> {
  hashKey ??= SystemCrypto.getInstance()
    .getJWTSecret()
    .then((secret) => createHmac("sha256", secret).update("edits").digest())
    .catch((error) => {
      hashKey = null;
      throw error;
    });
  return hashKey;
}

export async function editVersionOf(
  record: string,
  fields: Record<string, unknown>,
): Promise<EditVersion> {
  const key = await versionKey();
  const version: EditVersion = {};
  for (const [field, value] of Object.entries(fields)) {
    if (NOT_EDITED.has(field)) continue;
    if (value === null || value === undefined || value === "") continue;
    version[field] = createHmac("sha256", key)
      .update(`${record}\u0000${field}\u0000${JSON.stringify(value)}`)
      .digest("base64url")
      .slice(0, 11);
  }
  return version;
}

/** A host with its other logins and the settings its tools keep for it. */
export async function hostEditVersion(
  hostId: number,
): Promise<EditVersion | null> {
  const [row] = await createCurrentHostDefaultsRepository().listHosts({
    hostIds: [hostId],
  });
  if (!row) return null;
  const fields: Record<string, unknown> = { ...row };
  const logins =
    await createCurrentHostProtocolAuthRepository().listRowsForHost(hostId);
  for (const login of logins) {
    for (const [column, value] of Object.entries(login)) {
      if (column === "hostId" || column === "protocol") continue;
      if (NOT_EDITED.has(column)) continue;
      fields[`protocolAuth.${login.protocol}.${column}`] = value;
    }
  }
  const settings =
    await createCurrentPluginSettingsRepository().getAllForScopeIds("host", [
      String(hostId),
    ]);
  for (const setting of settings) {
    fields[`pluginSettings.${setting.pluginId}.${setting.key}`] = setting.value;
  }
  return editVersionOf(`host:${hostId}`, fields);
}

export async function credentialEditVersion(
  credentialId: number,
): Promise<EditVersion | null> {
  const row = await createCurrentCredentialRepository().findById(credentialId);
  return row ? credentialRowVersion(row) : null;
}

/** From the row as stored, never the decrypted one. */
export function credentialRowVersion(row: {
  id: number;
}): Promise<EditVersion> {
  return editVersionOf(`credential:${row.id}`, row);
}

export function snippetEditVersion(row: { id: number }): Promise<EditVersion> {
  return editVersionOf(`snippet:${row.id}`, row);
}

/**
 * The fields that changed since `sent` was made, or null when a save can go
 * ahead. A client that sends no version saves over whatever is there, as
 * before 27.1.
 */
export function changedFields(
  sent: unknown,
  now: EditVersion | null,
): string[] | null {
  if (sent === undefined || sent === null || !now) return null;
  const then = isRecord(sent) ? sent : {};
  const changed = [
    ...new Set([...Object.keys(then), ...Object.keys(now)]),
  ].filter((field) => then[field] !== now[field]);
  return changed.length > 0 ? changed.sort() : null;
}

/** The body of the 409 a stale save gets. */
export function editConflict(changed: string[], current: unknown) {
  return {
    error: "This changed since you opened it",
    code: "EDIT_CONFLICT",
    changed,
    current,
  };
}

const running = new Map<string, Promise<unknown>>();

/** One save of a record at a time, so the check and the write belong together. */
export async function withEditLock<T>(
  record: string,
  save: () => Promise<T>,
): Promise<T> {
  const before = running.get(record) ?? Promise.resolve();
  const next = before.then(save, save);
  const settled = next.then(
    () => undefined,
    () => undefined,
  );
  running.set(record, settled);
  try {
    return await next;
  } finally {
    if (running.get(record) === settled) running.delete(record);
  }
}
