import * as React from "react";
import { useTranslation } from "react-i18next";
import { getRoles } from "@/api/rbac-api";
import type { Role } from "@/main-axios";
import { usePermissions } from "@/hooks/use-permissions";
import { hasUserAdminApi, requireUserAdminApi } from "../user-admin-api";
import { useSettings } from "../context";
import { Advanced, Block, PlaceBody, ServerSwitch } from "../parts";
import { AccessReview } from "./users/AccessReview";
import { Invites } from "./users/Invites";
import { Roles } from "./users/Roles";
import { UserList } from "./users/UserList";
import { UserPage } from "./users/UserPage";
import type { AdminUser } from "./users/shared";

/** Settings > Users and roles. */
export default function UsersPlace() {
  const { t } = useTranslation();
  const { isAdmin, onOpenHostTab } = useSettings();
  const { has } = usePermissions();
  const [roles, setRoles] = React.useState<Role[]>([]);
  const [open, setOpen] = React.useState<AdminUser | null>(null);
  const [version, setVersion] = React.useState(0);

  const loadRoles = React.useCallback(() => {
    getRoles()
      .then(({ roles: list }) => setRoles(list))
      .catch(() => {});
  }, []);
  React.useEffect(loadRoles, [loadRoles]);

  if (open)
    return (
      <UserPage
        key={open.id}
        user={open}
        roles={roles}
        isAdmin={isAdmin}
        onOpenHostTab={onOpenHostTab}
        onBack={() => setOpen(null)}
        onChange={(changes) => {
          setOpen((user) => (user ? { ...user, ...changes } : user));
          setVersion((n) => n + 1);
        }}
        onDeleted={() => {
          setOpen(null);
          setVersion((n) => n + 1);
        }}
      />
    );

  const canViewUsers = isAdmin || has("admin.users.view");
  const bypass = hasUserAdminApi("getAdminHostBypass", "updateAdminHostBypass");
  return (
    <PlaceBody>
      {canViewUsers && (
        <>
          <UserList
            canManage={isAdmin || has("admin.users.manage")}
            onOpen={setOpen}
            version={version}
          />
          <Invites
            roles={roles}
            canManage={isAdmin || has("admin.users.manage")}
            isAdmin={isAdmin}
          />
        </>
      )}
      {(isAdmin || has("admin.roles.manage")) && (
        <Roles roles={roles} setRoles={setRoles} reload={loadRoles} />
      )}
      {canViewUsers && <AccessReview roles={roles} />}
      {isAdmin && bypass && (
        <Block>
          <Advanced>
            <ServerSwitch
              id="users.adminHostAccess"
              label={t("admin.adminHostBypass")}
              hint={t("admin.adminHostBypassDesc")}
              load={() =>
                requireUserAdminApi()
                  .getAdminHostBypass()
                  .then((answer) => answer.enabled)
              }
              save={(on) => requireUserAdminApi().updateAdminHostBypass(on)}
            />
          </Advanced>
        </Block>
      )}
    </PlaceBody>
  );
}
