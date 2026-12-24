/* eslint-disable react-refresh/only-export-components */
import "@/i18n/parts/server-place-settings";
import "@/i18n/parts/admin";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/badge";
import { Button } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
import type { PermissionCatalogEntry } from "@/main-axios";
import type { PluginSummary } from "@/api/plugins-api";
import { pluginKey } from "@/lib/plugin-i18n";

/** Plain names for core's own permissions. */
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

export type PermissionSection = "core" | "features" | "plugins";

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

type Translate = (key: string, options?: Record<string, unknown>) => string;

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

function Group({
  entry,
  chosen,
  toggle,
  plugin,
}: {
  entry: PermissionCatalogEntry;
  chosen: Set<string>;
  toggle: (permission: string) => void;
  plugin: boolean;
}) {
  const { t } = useTranslation();
  const all = `${entry.group}.*`;
  const allOn = chosen.has(all);
  return (
    <fieldset className="flex flex-col gap-1">
      <label className="flex items-center gap-2 text-normal font-strong">
        <Checkbox checked={allOn} onCheckedChange={() => toggle(all)} />
        {groupName(t, entry)}
        {plugin && entry.enabled === false && (
          <Badge>{t("admin.rolePermissions.pluginDisabled")}</Badge>
        )}
      </label>
      <div className="flex flex-col gap-1 ps-6">
        {entry.permissions.map((permission) => (
          <label
            key={permission}
            title={permission}
            className="flex items-center gap-2 text-normal"
          >
            <Checkbox
              checked={allOn || chosen.has(permission)}
              disabled={allOn}
              onCheckedChange={() => toggle(permission)}
            />
            {permissionName(t, entry, permission)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Ticks for every permission a role can hold, grouped by feature. */
export function PermissionEditor({
  catalog,
  plugins,
  initial,
  saving,
  onSave,
  onCancel,
}: {
  catalog: PermissionCatalogEntry[];
  plugins: Pick<PluginSummary, "id" | "builtIn">[];
  initial: string[];
  saving: boolean;
  onSave: (permissions: string[]) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [chosen, setChosen] = React.useState(() => new Set(initial));
  const toggle = (permission: string) =>
    setChosen((current) => {
      const next = new Set(current);
      if (next.has(permission)) next.delete(permission);
      else next.add(permission);
      return next;
    });
  const sections = sortCatalog(catalog, plugins);
  return (
    <div className="flex flex-col gap-4 py-2 ps-6">
      {(["core", "features", "plugins"] as const).map((section) =>
        sections[section].length ? (
          <div key={section} className="flex flex-col gap-3">
            {section !== "core" && (
              <p className="text-small text-fg-dim">
                {t(`settings.users.permSection.${section}`)}
              </p>
            )}
            {sections[section].map((entry) => (
              <Group
                key={entry.group}
                entry={entry}
                chosen={chosen}
                toggle={toggle}
                plugin={section === "plugins"}
              />
            ))}
          </div>
        ) : null,
      )}
      <div className="flex items-center gap-2">
        <Button
          variant="primary"
          busy={saving}
          onClick={() => onSave([...chosen])}
        >
          {t("admin.rolePermissions.save")}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          {t("common.cancel")}
        </Button>
      </div>
    </div>
  );
}
