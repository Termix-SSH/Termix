import * as React from "react";
import { useTranslation } from "react-i18next";
import { getRoles } from "@/api/rbac-api";
import type { Role } from "@/api/types";
import { usePermissions } from "@/hooks/use-permissions";
import {
  getAdminHostBypass,
  updateAdminHostBypass,
} from "@/api/user-lifecycle-api";
import { useSettings } from "../context";
import { PlaceBody, ServerSwitch } from "../parts";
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
  const [openTab, setOpenTab] = React.useState<string>();
  const [version, setVersion] = React.useState(0);

  const loadRoles = React.useCallback(() => {
    getRoles()
      .then(({ roles: list }) => setRoles(list))
      .catch(() => {});
  }, []);
  React.useEffect(loadRoles, [loadRoles]);

  const canViewUsers = isAdmin || has("admin.users.view");
  // The list stays in place behind the page, with its search and page number.
  return (
    <>
      {open && (
        <UserPage
          key={open.id}
          user={open}
          initialTab={openTab}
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
      )}
      <div hidden={!!open}>
        <PlaceBody>
          {canViewUsers && (
            <>
              <UserList
                canManage={isAdmin || has("admin.users.manage")}
                onOpen={(user, tab) => {
                  setOpenTab(tab);
                  setOpen(user);
                }}
                version={version}
              >
                {isAdmin && (
                  <ServerSwitch
                    id="users.adminHostAccess"
                    label={t("admin.adminHostBypass")}
                    hint={t("admin.adminHostBypassDesc")}
                    load={() =>
                      getAdminHostBypass().then((answer) => answer.enabled)
                    }
                    save={(on) => updateAdminHostBypass(on)}
                  />
                )}
              </UserList>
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
        </PlaceBody>
      </div>
    </>
  );
}
