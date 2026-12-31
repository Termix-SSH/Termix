/**
 * One set of changes applied to many hosts. Each host goes through the same
 * write path as a single edit, so access, locks, host defaults and shares
 * behave the same, and one host failing never stops the rest.
 */

import { runAsActor } from "../plugins/actor.js";
import {
  MAX_BULK_EDIT_HOSTS,
  type BulkEditChanges,
  type BulkEditFailure,
  type BulkEditResult,
} from "../../types/bulk-edit.js";
import { CORE_NAMESPACE } from "../../types/host-defaults.js";
import {
  logAudit,
  getAuditUsername,
  type getRequestMeta,
} from "../audit/audit-logger.js";
import { createCurrentHostDefaultsRepository } from "../database/repositories/factory.js";
import type { HostRow } from "../database/repositories/host-defaults-repository.js";
import { sshLogger } from "../logging/logger.js";
import { PermissionManager } from "../rbac/permission-manager.js";
import type { PluginManifest } from "../plugins/sdk/manifest.js";
import {
  findField,
  setSetting,
  validateSettingsSave,
} from "../plugins/settings.js";
import {
  coerceSettingValue,
  validateSettingValue,
} from "../plugins/sdk/settings.js";
import { canWriteSettingField } from "../plugins/settings-access.js";
import { withEditLock } from "../edits/edit-version.js";
import { getErrorMessage } from "../utils/error-message.js";
import { isRecord } from "../utils/values.js";
import { isDefaultableField } from "./defaults/catalog.js";
import { writeCoreDefault } from "./defaults/core-columns.js";
import {
  applyDefaultsAfterHostWrites,
  loadDefaultsContext,
  type DefaultsContext,
} from "./defaults/index.js";
import { changeHostOverrides } from "./defaults/overrides.js";
import { bulkProtocolLogins } from "./bulk-protocol-logins.js";
import { loadHostPluginSettings, touchHost } from "./host-plugin-settings.js";
import { hostSettingsPlugins } from "./host-settings-plugins.js";
import { saveHostEdit } from "./host-update.js";
import { assertHostsUnlocked, HostLockedError } from "./locks.js";
import { findUsableCredential } from "./usable-credential.js";

const permissionManager = PermissionManager.getInstance();

/** A request the whole batch is refused for. */
export class BulkEditInputError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = "BulkEditInputError";
  }
}

const BOOLEAN_KEYS = [
  "allowLegacyAlgorithms",
  "agentForwarding",
  "forceKeyboardInteractive",
  "statusCheckEnabled",
  "careful",
] as const;

const CHANGE_KEYS = new Set<string>([
  "credentialId",
  "username",
  "port",
  "jumpHosts",
  "keepaliveInterval",
  "keepaliveCountMax",
  "statusCheckInterval",
  "pluginSettings",
  ...BOOLEAN_KEYS,
]);

function wholeNumber(value: unknown, min: number, max: number, name: string) {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < min ||
    value > max
  ) {
    throw new BulkEditInputError(
      `${name} must be a whole number from ${min} to ${max}`,
    );
  }
  return value;
}

export function readBulkHostIds(value: unknown): number[] {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.length > MAX_BULK_EDIT_HOSTS ||
    value.some((id) => !Number.isSafeInteger(id) || (id as number) <= 0)
  ) {
    throw new BulkEditInputError(
      `hostIds must be 1 to ${MAX_BULK_EDIT_HOSTS} host ids`,
    );
  }
  return [...new Set(value as number[])];
}

/** The number changes, with the range each may have. */
const NUMBER_KEYS = {
  credentialId: [1, Number.MAX_SAFE_INTEGER],
  port: [1, 65535],
  keepaliveInterval: [1, 3600],
  keepaliveCountMax: [1, 100],
} as const;

function readUsername(value: unknown): string {
  const username = typeof value === "string" ? value.trim() : "";
  if (!username || username.length > 255 || /[\u0000-\u001f]/.test(username)) {
    throw new BulkEditInputError("username must be 1 to 255 characters");
  }
  return username;
}

function readJumpHosts(value: unknown): { hostId: number }[] {
  if (!Array.isArray(value) || value.length > 10) {
    throw new BulkEditInputError("jumpHosts must be a list of up to 10 hosts");
  }
  return value.map((entry) => ({
    hostId: wholeNumber(
      isRecord(entry) ? entry.hostId : undefined,
      1,
      Number.MAX_SAFE_INTEGER,
      "jumpHosts.hostId",
    ),
  }));
}

/** Plugin id to its values, without the plugins that bring none. */
function readPluginSettings(
  value: unknown,
): Record<string, Record<string, unknown>> | undefined {
  if (!isRecord(value)) {
    throw new BulkEditInputError("pluginSettings must be an object");
  }
  const settings: Record<string, Record<string, unknown>> = {};
  for (const [pluginId, values] of Object.entries(value)) {
    if (!isRecord(values)) {
      throw new BulkEditInputError(
        `pluginSettings.${pluginId} must be an object`,
      );
    }
    if (Object.keys(values).length > 0) settings[pluginId] = values;
  }
  return Object.keys(settings).length > 0 ? settings : undefined;
}

export function readBulkChanges(value: unknown): BulkEditChanges {
  if (!isRecord(value)) throw new BulkEditInputError("changes is required");
  const unknown = Object.keys(value).filter((key) => !CHANGE_KEYS.has(key));
  if (unknown.length > 0) {
    throw new BulkEditInputError(`Unknown changes: ${unknown.join(", ")}`);
  }
  const changes: BulkEditChanges = {};
  for (const key of Object.keys(NUMBER_KEYS) as (keyof typeof NUMBER_KEYS)[]) {
    if (value[key] === undefined) continue;
    const [min, max] = NUMBER_KEYS[key];
    changes[key] = wholeNumber(value[key], min, max, key);
  }
  for (const key of BOOLEAN_KEYS) {
    if (value[key] === undefined) continue;
    if (typeof value[key] !== "boolean") {
      throw new BulkEditInputError(`${key} must be true or false`);
    }
    changes[key] = value[key];
  }
  if (value.username !== undefined) {
    changes.username = readUsername(value.username);
  }
  if (value.jumpHosts !== undefined) {
    changes.jumpHosts = readJumpHosts(value.jumpHosts);
  }
  const { statusCheckInterval } = value;
  if (statusCheckInterval !== undefined) {
    changes.statusCheckInterval =
      statusCheckInterval === null
        ? null
        : wholeNumber(statusCheckInterval, 5, 86400, "statusCheckInterval");
  }
  if (value.pluginSettings !== undefined) {
    const settings = readPluginSettings(value.pluginSettings);
    if (settings) changes.pluginSettings = settings;
  }
  if (Object.keys(changes).length === 0) {
    throw new BulkEditInputError("There is nothing to change");
  }
  return changes;
}

interface SettingWrite {
  manifest: PluginManifest;
  values: Record<string, unknown>;
  ownerOnly: boolean;
  /** False when every field is a personal one, which a lock leaves alone. */
  shared: boolean;
}

/** Checks the plugin settings once, before any host is touched. */
async function planSettings(
  userId: string,
  input: Record<string, Record<string, unknown>> = {},
): Promise<SettingWrite[]> {
  const running = new Map(hostSettingsPlugins().map((m) => [m.id, m]));
  const writes: SettingWrite[] = [];
  for (const [pluginId, values] of Object.entries(input)) {
    const manifest = running.get(pluginId);
    if (!manifest) {
      throw new BulkEditInputError(`${pluginId} has no host settings`);
    }
    let ownerOnly = false;
    let shared = false;
    for (const [key, value] of Object.entries(values)) {
      const field = findField(manifest, "host", key);
      if (!field || !isDefaultableField(field)) {
        throw new BulkEditInputError(`${pluginId}.${key} can't be set here`);
      }
      if (!(await canWriteSettingField(userId, manifest, "host", field))) {
        throw new BulkEditInputError(
          "You do not have permission to change this setting",
          403,
        );
      }
      const problem = validateSettingValue(
        field,
        coerceSettingValue(field, value),
      );
      if (problem) {
        throw new BulkEditInputError(`${pluginId}.${key}: ${problem}`);
      }
      ownerOnly ||= field.ownerOnly === true;
      shared ||= field.personal !== true;
    }
    writes.push({ manifest, values, ownerOnly, shared });
  }
  return writes;
}

/** What has to be true of the changes themselves, whichever hosts they hit. */
async function checkReferences(userId: string, changes: BulkEditChanges) {
  if (
    changes.credentialId !== undefined &&
    !(await findUsableCredential(changes.credentialId, userId))
  ) {
    throw new BulkEditInputError("That credential is not available", 403);
  }
  for (const { hostId } of changes.jumpHosts ?? []) {
    const access = await permissionManager.canAccessHost(
      userId,
      hostId,
      "connect",
    );
    if (!access.hasAccess) {
      throw new BulkEditInputError("A jump host is not available", 403);
    }
  }
}

/** The columns one host gets, and the core keys that become its own. */
export function bulkColumns(
  changes: BulkEditChanges,
  stored: HostRow,
  isOwner: boolean,
): {
  columns: Record<string, unknown>;
  body: Record<string, unknown>;
  own: string[];
} {
  const columns: Record<string, unknown> = {};
  const body: Record<string, unknown> = {};
  const own: string[] = [];
  const row = () => ({ ...stored, ...columns });
  const set = (key: string, value: unknown) => {
    Object.assign(
      columns,
      writeCoreDefault(key, value, row(), stored.sshOptions),
    );
    own.push(key);
  };

  if (changes.port !== undefined) {
    set("sshPort", changes.port);
    body.sshPort = changes.port;
  }
  if (changes.credentialId !== undefined) {
    set("auth", {
      authType: "credential",
      credentialId: changes.credentialId,
      overrideCredentialUsername: changes.username !== undefined,
    });
    // A password left over from password sign in would still be sent.
    if (stored.authType !== "credential") columns.password = null;
    body.authType = "credential";
    body.credentialId = changes.credentialId;
  }
  if (changes.username !== undefined) {
    columns.username = changes.username;
    body.username = changes.username;
    own.push("username");
    // Otherwise the credential's username would keep winning.
    if (
      isOwner &&
      changes.credentialId === undefined &&
      stored.authType === "credential"
    ) {
      columns.overrideCredentialUsername = true;
      own.push("auth");
    }
  }
  if (changes.jumpHosts !== undefined) {
    set("jumpHosts", changes.jumpHosts);
    body.jumpHosts = changes.jumpHosts;
  }
  for (const key of [
    "keepaliveInterval",
    "keepaliveCountMax",
    "allowLegacyAlgorithms",
    "agentForwarding",
    "forceKeyboardInteractive",
    "statusCheckEnabled",
    "statusCheckInterval",
    "careful",
  ] as const) {
    if (changes[key] === undefined) continue;
    set(key, changes[key]);
    body[key] = changes[key];
  }
  return { columns, body, own };
}

/** Why one host was left as it is. */
class HostRefused extends Error {
  constructor(
    readonly code: BulkEditFailure,
    message: string,
  ) {
    super(message);
  }
}

/** What the hosts of one bulk edit share. */
interface BulkEditRun {
  userId: string;
  changes: BulkEditChanges;
  requestMeta: ReturnType<typeof getRequestMeta>;
  settings: SettingWrite[];
  /** Whether anything but plugin settings changes. */
  hasColumns: boolean;
  /** Whether a managed host is left alone. */
  locks: boolean;
  desktopSettings: Awaited<ReturnType<typeof loadHostPluginSettings>>;
  defaultsOf: (ownerId: string) => Promise<DefaultsContext>;
}

function assertEditable(
  { changes, settings, locks }: BulkEditRun,
  stored: HostRow,
  isOwner: boolean,
): void {
  if (stored.sharedSource && process.env.ELECTRON_EMBEDDED === "true") {
    throw new HostRefused(
      "shared_copy",
      "This was shared with you and is managed on the server",
    );
  }
  if (changes.jumpHosts?.some((jump) => jump.hostId === stored.id)) {
    throw new HostRefused("self_jump", "A host can't jump through itself");
  }
  if (!isOwner && settings.some((write) => write.ownerOnly)) {
    throw new HostRefused(
      "owner_only",
      "Only the host's owner can change this setting",
    );
  }
  if (locks) assertHostsUnlocked([stored.id]);
}

async function assertSettingsValid(
  { userId, settings }: BulkEditRun,
  hostId: number,
): Promise<void> {
  for (const write of settings) {
    const problems = await runAsActor(userId, "request", () =>
      validateSettingsSave(
        write.manifest.id,
        "host",
        String(hostId),
        write.values,
      ),
    );
    const [first] = Object.values(problems);
    if (first) throw new HostRefused("failed", first);
  }
}

/** Saves the host's own columns, and says which core keys became its own. */
async function saveColumns(
  run: BulkEditRun,
  stored: HostRow,
  isOwner: boolean,
): Promise<string[]> {
  const { columns, body, own } = bulkColumns(run.changes, stored, isOwner);
  const saved = await saveHostEdit({
    userId: run.userId,
    hostId: String(stored.id),
    hostData: { name: stored.name, ip: stored.ip, ...body },
    columns,
    protocolAuthPatch: bulkProtocolLogins(
      run.changes,
      stored,
      run.desktopSettings.get(stored.id),
    ),
    requestMeta: run.requestMeta,
    batch: await run.defaultsOf(stored.userId),
  });
  if ("error" in saved) {
    throw new HostRefused(
      saved.status === 403 ? "owner_only" : "failed",
      saved.error,
    );
  }
  return own;
}

/** Saves one host and returns the keys that became its own. */
async function editHost(
  run: BulkEditRun,
  hostId: number,
  isOwner: boolean,
): Promise<Array<[string, string]>> {
  // Read here, so an edit saved a moment ago is not undone.
  const [stored] = await createCurrentHostDefaultsRepository().listHosts({
    hostIds: [hostId],
  });
  if (!stored) throw new HostRefused("denied", "You can't edit this host");
  assertEditable(run, stored, isOwner);
  await assertSettingsValid(run, hostId);

  const keys: Array<[string, string]> = [];
  if (run.hasColumns) {
    for (const key of await saveColumns(run, stored, isOwner)) {
      keys.push([CORE_NAMESPACE, key]);
    }
  }
  for (const { manifest, values } of run.settings) {
    for (const [key, value] of Object.entries(values)) {
      const problem = await setSetting(
        manifest,
        "host",
        String(hostId),
        key,
        value,
      );
      if (problem) throw new Error(problem);
      keys.push([manifest.id, key]);
    }
  }
  if (run.settings.length > 0) await touchHost(hostId);
  if (!run.hasColumns) {
    await logAudit({
      userId: run.userId,
      username: await getAuditUsername(run.userId),
      action: "update_host",
      resourceType: "host",
      resourceId: String(hostId),
      resourceName: stored.name ?? stored.ip ?? String(hostId),
      ...run.requestMeta,
      success: true,
    });
  }
  return keys;
}

/** The answer for a host whose edit threw. */
function failure(
  userId: string,
  hostId: number,
  name: string | null,
  error: unknown,
): BulkEditResult {
  const answer = (code: BulkEditFailure, text: string): BulkEditResult => ({
    hostId,
    name,
    ok: false,
    code,
    error: text,
  });
  if (error instanceof HostRefused) return answer(error.code, error.message);
  if (error instanceof HostLockedError) return answer("locked", error.message);
  sshLogger.warn("Bulk edit of a host failed", {
    operation: "host_bulk_edit",
    userId,
    hostId,
    error: getErrorMessage(error),
  });
  return answer("failed", "Could not save this host");
}

export async function applyBulkEdit({
  userId,
  hostIds,
  changes,
  requestMeta,
}: {
  userId: string;
  hostIds: number[];
  changes: BulkEditChanges;
  requestMeta: ReturnType<typeof getRequestMeta>;
}): Promise<BulkEditResult[]> {
  const settings = await planSettings(userId, changes.pluginSettings);
  await checkReferences(userId, changes);
  const hasColumns = Object.keys(changes).some(
    (key) => key !== "pluginSettings",
  );
  const rows = await createCurrentHostDefaultsRepository().listHosts({
    hostIds,
  });
  const names = new Map(rows.map((row) => [row.id, row.name ?? row.ip]));

  // Shared hosts belong to others, so there can be more than one owner.
  const contexts = new Map<string, Promise<DefaultsContext>>();
  const run: BulkEditRun = {
    userId,
    changes,
    requestMeta,
    settings,
    hasColumns,
    locks: hasColumns || settings.some((write) => write.shared),
    desktopSettings: await loadHostPluginSettings(
      rows.filter((row) => !row.enableSsh).map((row) => row.id),
    ),
    defaultsOf: (ownerId) => {
      const context = contexts.get(ownerId) ?? loadDefaultsContext(ownerId);
      contexts.set(ownerId, context);
      return context;
    },
  };

  const accessTo = await permissionManager.hostAccessChecker(userId);
  const results: BulkEditResult[] = [];
  /** Hosts grouped by the keys that became their own, to write them at once. */
  const owned = new Map<string, number[]>();
  for (const hostId of hostIds) {
    // A host the user can't see is never named.
    const visible = names.has(hostId) && accessTo(hostId).hasAccess;
    const name = visible ? (names.get(hostId) ?? null) : null;
    try {
      const access = accessTo(hostId, "edit");
      if (!visible || !access.hasAccess) {
        throw new HostRefused("denied", "You can't edit this host");
      }
      const keys = await withEditLock(`host:${hostId}`, () =>
        editHost(run, hostId, access.isOwner),
      );
      const group = JSON.stringify(keys);
      owned.set(group, [...(owned.get(group) ?? []), hostId]);
      results.push({ hostId, name, ok: true });
    } catch (error) {
      results.push(failure(userId, hostId, name, error));
    }
  }

  for (const [group, ids] of owned) {
    await changeHostOverrides(ids, { own: JSON.parse(group) });
  }
  await applyDefaultsAfterHostWrites(
    results.filter((result) => result.ok).map((result) => result.hostId),
  );
  return results;
}
