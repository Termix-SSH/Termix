import * as React from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/badge";
import { Button } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
import type { PermissionCatalogEntry } from "@/main-axios";
import type { PluginSummary } from "@/api/plugins-api";
import {
  groupName,
  permissionName,
  sortCatalog,
} from "@/settings/server/users/permission-names";

export type PermissionSection = "core" | "features" | "plugins";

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
