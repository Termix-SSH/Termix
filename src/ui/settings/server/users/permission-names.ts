/** Plain names for core's own permissions. */

import type { PluginSummary } from "@/api/plugins-api";
import type { PermissionCatalogEntry } from "@/main-axios";
import type { PermissionSection } from "@/settings/server/users/PermissionEditor";
import { pluginKey } from "@/lib/plugin-i18n";

export const CORE_PERMISSION_NAMES: Record<string, string> = {
  "hosts.view": "settings.users.perm.hostsView",
  "hosts.create": "settings.users.perm.hostsCreate",
  "hosts.edit": "settings.users.perm.hostsEdit",
  "hosts.delete": "settings.users.perm.hostsDelete",
  "hosts.share": "settings.users.perm.hostsShare",
  "credentials.view": "settings.users.perm.credentialsView",
  "credentials.create": "settings.users.perm.credentialsCreate",
  "credentials.edit": "settings.users.perm.credentialsEdit",
  "credentials.delete": "settings.users.perm.credentialsDelete",
  "credentials.share": "settings.users.perm.credentialsShare",
  "network.scan": "settings.users.perm.networkScan",
  "admin.users.view": "settings.users.perm.usersView",
  "admin.users.manage": "settings.users.perm.usersManage",
  "admin.audit.view": "settings.users.perm.auditView",
  "admin.roles.manage": "settings.users.perm.rolesManage",
  "admin.settings.manage": "settings.users.perm.settingsManage",
  "admin.sessions.manage": "settings.users.perm.sessionsManage",
  "admin.operations.view": "settings.users.perm.operationsView",
  "admin.plugins.manage": "settings.users.perm.pluginsManage",
};

/**
 * Splits the catalog into core's own groups, built-in features and
 * plugins from other people, each group under its own name.
 */
export function sortCatalog(
  catalog: PermissionCatalogEntry[],
  plugins: Pick<PluginSummary, "id" | "builtIn">[],
): Record<PermissionSection, PermissionCatalogEntry[]> {
  const builtIn = new Set(plugins.filter((p) => p.builtIn).map((p) => p.id));
  const out: Record<PermissionSection, PermissionCatalogEntry[]> = {
    core: [],
    features: [],
    plugins: [],
  };
  for (const entry of catalog) {
    if (!entry.pluginId) out.core.push(entry);
    else if (builtIn.has(entry.pluginId)) out.features.push(entry);
    else out.plugins.push(entry);
  }
  return out;
}

export function permissionName(
  t: Translate,
  entry: PermissionCatalogEntry,
  permission: string,
): string {
  const core = CORE_PERMISSION_NAMES[permission];
  if (core) return t(core);
  const item = entry.items?.find((i) => i.permission === permission);
  if (item && entry.pluginId)
    return t(pluginKey(entry.pluginId, item.titleKey));
  if (item) return t(item.titleKey);
  return permission;
}

export function groupName(t: Translate, entry: PermissionCatalogEntry): string {
  return entry.label ?? (entry.labelKey ? t(entry.labelKey) : entry.group);
}

export type Translate = (
  key: string,
  options?: Record<string, unknown>,
) => string;
