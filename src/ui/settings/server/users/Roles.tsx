import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Badge } from "@/components/badge";
import { Button, AddButton } from "@/components/button";
import { Input } from "@/components/input";
import { KeyIcon, PeopleIcon, TrashIcon } from "@/components/icons";
import { ListCard, ListRow } from "@/components/list";
import { useConfirm } from "@/components/surface/surface-hooks";
import {
  notifyPermissionsChanged,
  usePermissions,
} from "@/hooks/use-permissions";
import {
  createRole,
  deleteRole,
  getPermissionsCatalog,
  updateRole,
  type PermissionCatalogEntry,
} from "@/api/rbac-api";
import type { Role } from "@/api/types";
import { roleLabel } from "@/lib/role-label";
import { useInstalledPlugins } from "@/hooks/use-installed-plugins";
import { SettingRow } from "../../parts";
import { PermissionEditor } from "./PermissionEditor";
import { apiErrorMessage } from "@/lib/error-message";
import { rolePermissions } from "@/settings/server/users/role-permissions";

function NewRole({
  onCreated,
  onCancel,
}: {
  onCreated: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = React.useState("");
  const [displayName, setDisplayName] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [saving, setSaving] = React.useState(false);

  const create = async () => {
    if (!name.trim() || !displayName.trim()) {
      toast.error(t("admin.createRoleRequired"));
      return;
    }
    setSaving(true);
    try {
      await createRole({
        name: name.trim(),
        displayName: displayName.trim(),
        description: description.trim() || null,
      });
      toast.success(t("admin.createRoleSuccess", { name: displayName.trim() }));
      onCreated();
    } catch (error) {
      toast.error(apiErrorMessage(error, t("admin.createRoleFailed")));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <Input
        aria-label={t("admin.roleName")}
        placeholder={t("admin.roleNamePlaceholder")}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <Input
        aria-label={t("admin.roleDisplayName")}
        placeholder={t("admin.roleDisplayNamePlaceholder")}
        value={displayName}
        onChange={(event) => setDisplayName(event.target.value)}
      />
      <Input
        aria-label={t("admin.roleDescription")}
        placeholder={t("admin.roleDescription")}
        value={description}
        onChange={(event) => setDescription(event.target.value)}
      />
      <div className="flex items-center gap-2">
        <Button variant="primary" busy={saving} onClick={() => void create()}>
          {t("admin.createRole")}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          {t("common.cancel")}
        </Button>
      </div>
    </div>
  );
}

/** Roles and what each one may do. */
export function Roles({
  roles,
  setRoles,
  reload,
}: {
  roles: Role[];
  setRoles: React.Dispatch<React.SetStateAction<Role[]>>;
  reload: () => void;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const plugins = useInstalledPlugins();
  const { has } = usePermissions();
  const [creating, setCreating] = React.useState(false);
  const [catalog, setCatalog] = React.useState<PermissionCatalogEntry[]>([]);
  const [editing, setEditing] = React.useState<number | null>(null);
  const [saving, setSaving] = React.useState(false);

  const edit = async (role: Role) => {
    if (editing === role.id) {
      setEditing(null);
      return;
    }
    try {
      if (!catalog.length)
        setCatalog((await getPermissionsCatalog()).catalog ?? []);
      setEditing(role.id);
    } catch (error) {
      toast.error(apiErrorMessage(error, t("admin.rolePermissions.loadError")));
    }
  };

  const save = async (role: Role, permissions: string[]) => {
    setSaving(true);
    try {
      await updateRole(role.id, { permissions });
      // The editing admin may hold this role, so re-read our own grants
      // rather than leaving gated UI stale until the next reload.
      notifyPermissionsChanged();
      setRoles((list) =>
        list.map((entry) =>
          entry.id === role.id ? { ...entry, permissions } : entry,
        ),
      );
      setEditing(null);
      toast.success(t("admin.rolePermissions.saved"));
    } catch (error) {
      toast.error(apiErrorMessage(error, t("admin.rolePermissions.saveError")));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (role: Role) => {
    const ok = await confirm({
      title: t("admin.deleteRoleConfirm", { name: role.displayName }),
      confirmLabel: t("common.delete"),
    });
    if (!ok) return;
    try {
      await deleteRole(role.id);
      setRoles((list) => list.filter((entry) => entry.id !== role.id));
      toast.success(t("admin.deleteRoleSuccess", { name: role.displayName }));
    } catch (error) {
      toast.error(apiErrorMessage(error, t("admin.deleteRoleFailed")));
    }
  };

  return (
    <SettingRow
      id="users.roles"
      label={t("admin.sectionRoles")}
      hint={t("admin.rolesCount", { count: roles.length })}
      wide
    >
      {creating ? (
        <NewRole
          onCancel={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            reload();
          }}
        />
      ) : (
        <AddButton
          className="w-fit"
          onClick={() => setCreating(true)}
          label={t("admin.createRole")}
        />
      )}
      <div className="flex flex-col gap-2">
        {roles.map((role) => {
          const permissions = rolePermissions(role);
          // The admin role always has every right.
          const editable = role.name !== "admin";
          const deletable = !role.isSystem && permissions.every(has);
          return (
            <ListCard key={role.id}>
              <ListRow
                icon={<PeopleIcon />}
                title={roleLabel(t, role.displayName)}
                selected={editing === role.id}
                onSelect={editable ? () => void edit(role) : undefined}
                end={
                  <>
                    {permissions.length > 0 && (
                      <Badge>
                        {permissions.includes("*")
                          ? t("admin.rolePermissions.all")
                          : t("admin.rolePermissions.count", {
                              count: permissions.length,
                            })}
                      </Badge>
                    )}
                    <Badge variant={role.isSystem ? "neutral" : "accent"}>
                      {role.isSystem
                        ? t("admin.systemBadge")
                        : t("admin.customBadge")}
                    </Badge>
                  </>
                }
                menu={[
                  ...(editable
                    ? [
                        {
                          id: "permissions",
                          label: t("admin.rolePermissions.editAction"),
                          icon: <KeyIcon />,
                          onSelect: () => void edit(role),
                        },
                      ]
                    : []),
                  ...(!deletable
                    ? []
                    : [
                        {
                          id: "delete",
                          label: t("common.delete"),
                          icon: <TrashIcon />,
                          danger: true,
                          onSelect: () => void remove(role),
                        },
                      ]),
                ]}
              />
              {editing === role.id && (
                <PermissionEditor
                  catalog={catalog}
                  plugins={plugins}
                  initial={permissions}
                  saving={saving}
                  has={has}
                  onSave={(next) => void save(role, next)}
                  onCancel={() => setEditing(null)}
                />
              )}
            </ListCard>
          );
        })}
      </div>
    </SettingRow>
  );
}
