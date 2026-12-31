/**
 * Host plugin settings over sync. A host row travels with a
 * pluginSettings map of its non-secret values; a plugin whose value refers to
 * one of its own rows by local id translates it with a registered
 * ctx.registry.provide("<id>.hostSettingsSync", { exportValue, importValue }).
 */

import { createCurrentHostResolutionRepository } from "../database/repositories/factory.js";
import { consume } from "../plugins/registry.js";
import {
  declaredFields,
  getAllHostSettings,
  setSetting,
} from "../plugins/settings.js";
import { canWriteSettingField } from "../plugins/settings-access.js";
import { databaseLogger } from "../logging/logger.js";
import type { DefaultOverrides } from "../../types/host-defaults.js";
import {
  loadHostPluginSettings,
  visibleHostPluginSettings,
} from "../hosts/host-plugin-settings.js";
import {
  hostSettingsPlugins,
  type HostPluginSettings,
} from "../hosts/host-settings-plugins.js";
import { isDefaultableField } from "../hosts/defaults/catalog.js";
import { applyPersonalHostValues } from "../hosts/defaults/personal.js";
import {
  deletePendingHostSettings,
  getPendingHostSettings,
  listPendingHostSettings,
  setPendingHostSettings,
} from "./pending-host-settings.js";
import { getErrorMessage } from "../utils/error-message.js";

export interface PluginHostSettingsSync {
  exportValue?: (key: string, value: unknown) => unknown | Promise<unknown>;
  /** `userId` is whose record the value belongs to. */
  importValue?: (
    key: string,
    value: unknown,
    userId: string,
  ) => unknown | Promise<unknown>;
}

/** Who shared hosts' copies are for, and the share level of each host. */
interface SharedHostsViewer {
  userId: string;
  levels: Map<number, string>;
}

/**
 * What hosts carry to the other side of a sync pair, by host id. With a
 * viewer, only what that user sees of hosts shared with them, as the host
 * routes show it.
 */
export async function exportHostPluginSettings(
  hostIds: number[],
  viewer?: SharedHostsViewer,
): Promise<Map<number, HostPluginSettings>> {
  if (!viewer) return exportRunningPlugins(hostIds, null, false);
  const settings = await loadHostPluginSettings(hostIds);
  await applyPersonalHostValues(settings, viewer.userId).catch(() => {});
  const visible = new Map(
    [...settings].map(([id, values]) => [
      id,
      visibleHostPluginSettings(values, {
        isShared: true,
        permissionLevel: viewer.levels.get(id),
      }),
    ]),
  );
  return exportRunningPlugins(hostIds, visible, false);
}

/**
 * What hosts carry from a linked desktop back to its server: the values the
 * desktop holds, from the server or set here, never a plugin's built-in
 * default, and what it keeps for plugins not running here. A host then reads
 * the same whichever plugins run here, so one starting is not an edit.
 */
export async function exportLinkedHostPluginSettings(
  hostIds: number[],
): Promise<Map<number, HostPluginSettings>> {
  const result = await exportRunningPlugins(hostIds, null, true);
  for (const [hostId, kept] of await getPendingHostSettings(hostIds)) {
    result.set(hostId, { ...result.get(hostId), ...kept });
  }
  return result;
}

async function exportRunningPlugins(
  hostIds: number[],
  visible: Map<number, HostPluginSettings> | null,
  storedOnly: boolean,
): Promise<Map<number, HostPluginSettings>> {
  const result = new Map<number, HostPluginSettings>(
    hostIds.map((id) => [id, {}]),
  );
  for (const manifest of hostSettingsPlugins()) {
    const declared = declaredFields(manifest, "host").filter(
      (field) => field.type !== "secret",
    );
    if (declared.length === 0) continue;
    const stored = visible
      ? null
      : await getAllHostSettings(manifest, hostIds, {
          redactSecrets: true,
          storedOnly,
        });
    const hook = consume<PluginHostSettingsSync>(
      `${manifest.id}.hostSettingsSync`,
    );
    for (const hostId of hostIds) {
      const values =
        (visible ? visible.get(hostId)?.[manifest.id] : stored?.get(hostId)) ??
        {};
      const fields = declared.filter((field) =>
        visible
          ? field.key in values
          : // A field with nothing stored would go out as the plugin's
            // built-in default. One without a default has no value to send
            // either way.
            !storedOnly || field.key in values || field.default === undefined,
      );
      if (fields.length === 0) continue;
      const own: Record<string, unknown> = {};
      for (const field of fields) {
        const value = values[field.key];
        own[field.key] = hook?.exportValue
          ? await hook.exportValue(field.key, value)
          : value;
      }
      result.get(hostId)![manifest.id] = own;
    }
  }
  return result;
}

/**
 * Writes what a synced host carried, translated back to local ids. With
 * `only`, a classified namespace takes just the keys the host sets itself;
 * the rest follow this side's defaults and are written by the materialize
 * pass that follows.
 */
export async function importHostPluginSettings(
  hostId: number,
  carried: unknown,
  only?: DefaultOverrides | null,
  actorId?: string,
): Promise<void> {
  if (!carried || typeof carried !== "object") return;
  const byPlugin = carried as HostPluginSettings;
  const ownerId =
    await createCurrentHostResolutionRepository().findHostOwnerId(hostId);
  if (!ownerId) return;
  for (const manifest of hostSettingsPlugins()) {
    const own = byPlugin[manifest.id];
    if (!own || typeof own !== "object") continue;
    const hook = consume<PluginHostSettingsSync>(
      `${manifest.id}.hostSettingsSync`,
    );
    const ownKeys = only?.[manifest.id];
    for (const field of declaredFields(manifest, "host")) {
      if (field.type === "secret" || !(field.key in own)) continue;
      // A field no default can set is always the host's own.
      if (
        ownKeys &&
        isDefaultableField(field) &&
        !ownKeys.includes(field.key)
      ) {
        continue;
      }
      // A pushed value goes through the same field permission as the editor.
      if (
        actorId &&
        !(await canWriteSettingField(actorId, manifest, "host", field))
      )
        continue;
      try {
        const value = hook?.importValue
          ? await hook.importValue(field.key, own[field.key], ownerId)
          : own[field.key];
        await setSetting(manifest, "host", hostId, field.key, value);
      } catch (error) {
        databaseLogger.warn("Could not apply a synced host plugin setting", {
          operation: "sync_host_plugin_settings",
          pluginId: manifest.id,
          hostId,
          key: field.key,
          error: getErrorMessage(error),
        });
      }
    }
  }
}

/**
 * A linked desktop takes its server's values as sent. Those of a plugin not
 * running here are kept as they came, until the server sends the host again
 * or the plugin starts.
 */
export async function importLinkedHostPluginSettings(
  hostId: number,
  carried: unknown,
): Promise<void> {
  if (!carried || typeof carried !== "object") return;
  const running = new Set(hostSettingsPlugins().map((manifest) => manifest.id));
  await importHostPluginSettings(hostId, carried);
  const kept: HostPluginSettings = {};
  for (const [pluginId, values] of Object.entries(carried)) {
    if (running.has(pluginId) || !values || typeof values !== "object") {
      continue;
    }
    kept[pluginId] = values as Record<string, unknown>;
  }
  await setPendingHostSettings(hostId, kept);
}

/** Writes what a linked desktop kept for the plugins that have started since. */
export async function applyPendingHostPluginSettings(): Promise<void> {
  const running = hostSettingsPlugins().map((manifest) => manifest.id);
  for (const { hostId, pluginId, settings } of await listPendingHostSettings(
    running,
  )) {
    await importHostPluginSettings(hostId, { [pluginId]: settings });
    await deletePendingHostSettings(hostId, pluginId);
  }
}
