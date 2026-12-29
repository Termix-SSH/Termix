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

export function readBulkChanges(value: unknown): BulkEditChanges {
  if (!isRecord(value)) throw new BulkEditInputError("changes is required");
  const unknown = Object.keys(value).filter((key) => !CHANGE_KEYS.has(key));
  if (unknown.length > 0) {
    throw new BulkEditInputError(`Unknown changes: ${unknown.join(", ")}`);
  }
  const changes: BulkEditChanges = {};
  if (value.credentialId !== undefined) {
    changes.credentialId = wholeNumber(
      value.credentialId,
      1,
      Number.MAX_SAFE_INTEGER,
      "credentialId",
    );
  }
  if (value.username !== undefined) {
    const username =
      typeof value.username === "string" ? value.username.trim() : "";
    if (
      !username ||
      username.length > 255 ||
      /[\u0000-\u001f]/.test(username)
    ) {
      throw new BulkEditInputError("username must be 1 to 255 characters");
    }
    changes.username = username;
  }
  if (value.port !== undefined) {
    changes.port = wholeNumber(value.port, 1, 65535, "port");
  }
  if (value.jumpHosts !== undefined) {
    const list = Array.isArray(value.jumpHosts) ? value.jumpHosts : null;
    if (!list || list.length > 10) {
      throw new BulkEditInputError(
        "jumpHosts must be a list of up to 10 hosts",
      );
    }
    changes.jumpHosts = list.map((entry) => ({
      hostId: wholeNumber(
        isRecord(entry) ? entry.hostId : undefined,
        1,
        Number.MAX_SAFE_INTEGER,
        "jumpHosts.hostId",
      ),
    }));
  }
  if (value.keepaliveInterval !== undefined) {
    changes.keepaliveInterval = wholeNumber(
      value.keepaliveInterval,
      1,
      3600,
      "keepaliveInterval",
    );
  }
  if (value.keepaliveCountMax !== undefined) {
    changes.keepaliveCountMax = wholeNumber(
      value.keepaliveCountMax,
      1,
      100,
      "keepaliveCountMax",
    );
  }
  for (const key of BOOLEAN_KEYS) {
    if (value[key] === undefined) continue;
    if (typeof value[key] !== "boolean") {
      throw new BulkEditInputError(`${key} must be true or false`);
    }
    changes[key] = value[key] as boolean;
  }
  if (value.statusCheckInterval !== undefined) {
    changes.statusCheckInterval =
      value.statusCheckInterval === null
        ? null
        : wholeNumber(
            value.statusCheckInterval,
            5,
            86400,
            "statusCheckInterval",
          );
  }
  if (value.pluginSettings !== undefined) {
    if (!isRecord(value.pluginSettings)) {
      throw new BulkEditInputError("pluginSettings must be an object");
    }
    const settings: Record<string, Record<string, unknown>> = {};
    for (const [pluginId, values] of Object.entries(value.pluginSettings)) {
      if (!isRecord(values)) {
        throw new BulkEditInputError(
          `pluginSettings.${pluginId} must be an object`,
        );
      }
      if (Object.keys(values).length > 0) settings[pluginId] = values;
    }
    if (Object.keys(settings).length > 0) changes.pluginSettings = settings;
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

function fail(
  hostId: number,
  name: string | null,
  code: BulkEditFailure,
  error: string,
): BulkEditResult {
  return { hostId, name, ok: false, code, error };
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
  const locks = hasColumns || settings.some((write) => write.shared);

  const rows = new Map(
    (await createCurrentHostDefaultsRepository().listHosts({ hostIds })).map(
      (row) => [row.id, row],
    ),
  );

  const desktopSettings = await loadHostPluginSettings(
    [...rows.values()].filter((row) => !row.enableSsh).map((row) => row.id),
  );

  // Shared hosts belong to others, so there can be more than one owner.
  const contexts = new Map<string, Promise<DefaultsContext>>();
  const defaultsOf = (ownerId: string) => {
    let context = contexts.get(ownerId);
    if (!context) {
      context = loadDefaultsContext(ownerId);
      contexts.set(ownerId, context);
    }
    return context;
  };
  const results: BulkEditResult[] = [];
  /** Hosts grouped by the keys that became their own, to write them at once. */
  const owned = new Map<string, number[]>();

  for (const hostId of hostIds) {
    const stored = rows.get(hostId);
    const connect = stored
      ? await permissionManager.canAccessHost(userId, hostId, "connect")
      : null;
    // A host the user can't see is never named.
    const name = connect?.hasAccess
      ? (stored!.name ?? stored!.ip ?? null)
      : null;
    const access = connect?.hasAccess
      ? await permissionManager.canAccessHost(userId, hostId, "edit")
      : null;
    if (!stored || !access?.hasAccess) {
      results.push(fail(hostId, name, "denied", "You can't edit this host"));
      continue;
    }
    if (stored.sharedSource && process.env.ELECTRON_EMBEDDED === "true") {
      results.push(
        fail(
          hostId,
          name,
          "shared_copy",
          "This was shared with you and is managed on the server",
        ),
      );
      continue;
    }
    if (changes.jumpHosts?.some((jump) => jump.hostId === hostId)) {
      results.push(
        fail(hostId, name, "self_jump", "A host can't jump through itself"),
      );
      continue;
    }
    if (!access.isOwner && settings.some((write) => write.ownerOnly)) {
      results.push(
        fail(
          hostId,
          name,
          "owner_only",
          "Only the host's owner can change this setting",
        ),
      );
      continue;
    }

    try {
      if (locks) assertHostsUnlocked([hostId]);
      let rejected: string | undefined;
      for (const write of settings) {
        rejected = Object.values(
          await runAsActor(userId, "request", () =>
            validateSettingsSave(
              write.manifest.id,
              "host",
              String(hostId),
              write.values,
            ),
          ),
        )[0];
        if (rejected) break;
      }
      if (rejected) {
        results.push(fail(hostId, name, "failed", rejected));
        continue;
      }

      const keys: Array<[string, string]> = [];
      if (hasColumns) {
        const { columns, body, own } = bulkColumns(
          changes,
          stored,
          access.isOwner,
        );
        const saved = await saveHostEdit({
          userId,
          hostId: String(hostId),
          hostData: { name: stored.name, ip: stored.ip, ...body },
          columns: { ...columns },
          protocolAuthPatch: bulkProtocolLogins(
            changes,
            stored,
            desktopSettings.get(hostId),
          ),
          requestMeta,
          batch: await defaultsOf(stored.userId),
        });
        if ("error" in saved) {
          results.push(
            fail(
              hostId,
              name,
              saved.status === 403 ? "owner_only" : "failed",
              saved.error,
            ),
          );
          continue;
        }
        keys.push(...own.map((key): [string, string] => [CORE_NAMESPACE, key]));
      }

      for (const { manifest, values } of settings) {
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
      if (settings.length > 0) await touchHost(hostId);
      if (!hasColumns) {
        await logAudit({
          userId,
          username: await getAuditUsername(userId),
          action: "update_host",
          resourceType: "host",
          resourceId: String(hostId),
          resourceName: name ?? String(hostId),
          ...requestMeta,
          success: true,
        });
      }

      const group = JSON.stringify(keys);
      owned.set(group, [...(owned.get(group) ?? []), hostId]);
      results.push({ hostId, name, ok: true });
    } catch (error) {
      if (error instanceof HostLockedError) {
        results.push(fail(hostId, name, "locked", error.message));
        continue;
      }
      sshLogger.warn("Bulk edit of a host failed", {
        operation: "host_bulk_edit",
        userId,
        hostId,
        error: getErrorMessage(error),
      });
      results.push(fail(hostId, name, "failed", "Could not save this host"));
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
