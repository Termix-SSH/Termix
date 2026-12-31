import { formatDateTime } from "@/lib/format";
import { SubPage } from "@/components/sub-page";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Badge } from "@/components/badge";
import { Button, IconButton } from "@/components/button";
import { FormRow } from "@/components/form-row";
import { DeviceDesktopIcon, SyncIcon, TrashIcon } from "@/components/icons";
import { ListRow } from "@/components/list";
import { ToolbarSelect } from "@/components/panel-layout";
import { TabStrip } from "@/components/tab-strip";
import { useConfirm } from "@/components/surface/surface-hooks";
import { usePermissions } from "@/hooks/use-permissions";
import { useActionSlot } from "@/hooks/use-action-slot";
import {
  deleteUser,
  getSessions,
  getUserList,
  revokeAllUserSessions,
  revokeSession,
} from "@/api/user-management-api";
import type { Role } from "@/api/types";
import type { Host } from "@/types/ui-types";
import { Block, LoadFailed, Muted, PlaceBody, PlaceLoading } from "../../parts";
import { LoginHistory } from "../LoginHistory";
import { sessionDevice } from "../session-device";
import { AccessReview } from "./AccessReview";
import { UserAccount } from "./UserAccount";
import { UserData } from "./UserData";
import { type AdminUser } from "./shared";
import { apiErrorMessage } from "@/lib/error-message";

type Session = Awaited<ReturnType<typeof getSessions>>["sessions"][number];

function UserSessions({ user }: { user: AdminUser }) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [sessions, setSessions] = React.useState<Session[] | null>(null);
  const [failed, setFailed] = React.useState(false);
  const load = React.useCallback(() => {
    setFailed(false);
    getSessions(user.id)
      .then(({ sessions: list }) =>
        // An older linked server answers with everyone's.
        setSessions(list.filter((session) => session.userId === user.id)),
      )
      .catch(() => setFailed(true));
  }, [user.id]);
  React.useEffect(load, [load]);
  const mayRevoke = !user.aboveCaller;

  const revokeAll = async () => {
    const ok = await confirm({
      title: t("admin.revokeAllSessionsConfirm", { username: user.username }),
      confirmLabel: t("admin.revokeAll"),
    });
    if (!ok) return;
    try {
      await revokeAllUserSessions(user.id);
      setSessions([]);
      toast.success(t("admin.allSessionsRevoked"));
    } catch (error) {
      toast.error(apiErrorMessage(error, t("admin.revokeSessionsFailed")));
    }
  };
  const revokeOne = async (session: Session) => {
    try {
      await revokeSession(session.id);
      setSessions((list) => list?.filter((s) => s.id !== session.id) ?? null);
    } catch (error) {
      toast.error(apiErrorMessage(error, t("admin.revokeSessionFailed")));
    }
  };

  return (
    <Block
      title={t("admin.manageTabSessions")}
      description={
        sessions
          ? t("admin.sessionsActive", { count: sessions.length })
          : undefined
      }
      actions={
        <>
          <IconButton label={t("common.refresh")} onClick={load}>
            <SyncIcon />
          </IconButton>
          {mayRevoke && !!sessions?.length && (
            <Button onClick={() => void revokeAll()}>
              {t("admin.revokeAll")}
            </Button>
          )}
        </>
      }
    >
      {failed && <LoadFailed onRetry={load} />}
      {!failed && !sessions && <PlaceLoading />}
      {sessions?.length === 0 && <Muted>{t("admin.noSessionsForUser")}</Muted>}
      <div className="flex flex-col gap-2">
        {sessions?.map((session) => (
          <ListRow
            boxed
            key={session.id}
            icon={<DeviceDesktopIcon />}
            title={sessionDevice(session.deviceInfo, t)}
            detail={t("admin.sessionActive", {
              time: formatDateTime(session.lastActiveAt),
            })}
            menu={
              mayRevoke
                ? [
                    {
                      id: "revoke",
                      label: t("admin.revokeSession"),
                      icon: <TrashIcon />,
                      danger: true,
                      onSelect: () => void revokeOne(session),
                    },
                  ]
                : undefined
            }
          />
        ))}
      </div>
    </Block>
  );
}

function DeleteUser({
  user,
  isAdmin,
  onDeleted,
}: {
  user: AdminUser;
  isAdmin: boolean;
  onDeleted: () => void;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [successor, setSuccessor] = React.useState(isAdmin ? "me" : "none");
  const [others, setOthers] = React.useState<{ id: string; name: string }[]>(
    [],
  );
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    getUserList()
      .then(({ users }) =>
        setOthers(
          users
            .filter((entry) => entry.userId !== user.id)
            .map((entry) => ({ id: entry.userId, name: entry.username })),
        ),
      )
      .catch(() => {});
  }, [user.id]);

  const run = async () => {
    const ok = await confirm({
      title: t("admin.deleteUserConfirm", { username: user.username }),
      description: t("manage.cannotBeUndone"),
    });
    if (!ok) return;
    setBusy(true);
    try {
      if (successor === "me") await deleteUser(user.username);
      else await deleteUser(user.username, successor);
      toast.success(t("admin.deleteUserSuccess", { username: user.username }));
      onDeleted();
    } catch (error) {
      toast.error(apiErrorMessage(error, t("admin.deleteUserFailed")));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Block
      title={t("admin.manageTabDanger")}
      description={t("admin.deleteUserDangerDesc", { username: user.username })}
    >
      <FormRow
        label={t("admin.deleteSuccessorLabel")}
        hint={t("admin.deleteSuccessorDesc")}
      >
        <ToolbarSelect
          label={t("admin.deleteSuccessorLabel")}
          value={successor}
          onChange={setSuccessor}
          options={[
            ...(isAdmin
              ? [{ value: "me", label: t("admin.deleteSuccessorMe") }]
              : []),
            ...others.map((other) => ({ value: other.id, label: other.name })),
            { value: "none", label: t("admin.deleteSuccessorNone") },
          ]}
        />
      </FormRow>
      <FormRow
        label=""
        hint={user.isAdmin ? t("admin.deleteUserAdminBlocked") : undefined}
      >
        <Button
          variant="danger"
          className="w-fit"
          busy={busy}
          disabled={user.isAdmin}
          onClick={() => void run()}
        >
          {t("admin.deleteUser", { username: user.username })}
        </Button>
      </FormRow>
    </Block>
  );
}

/** One user, opened from the list: account, data, access and sessions. */
export function UserPage({
  user,
  roles,
  isAdmin,
  initialTab = "account",
  onBack,
  onChange,
  onDeleted,
  onOpenHostTab,
}: {
  user: AdminUser;
  roles: Role[];
  isAdmin: boolean;
  initialTab?: string;
  onBack: () => void;
  onChange: (changes: Partial<AdminUser>) => void;
  onDeleted: () => void;
  onOpenHostTab?: (host: Host) => void;
}) {
  const { t } = useTranslation();
  const { has } = usePermissions();
  const canManage = isAdmin || (has("admin.users.manage") && !user.aboveCaller);
  const canManageSessions = isAdmin || has("admin.sessions.manage");
  const [tab, setTab] = React.useState(initialTab);

  const unlocked = user.dataUnlocked !== false;
  const pluginTabs = useActionSlot("admin.userTabs").filter(
    (entry) => entry.kind === "component" && entry.component,
  );
  const pluginTab = pluginTabs.find(
    (entry) => `plugin:${entry.actionId}` === tab,
  );

  const tabs = [
    { id: "account", label: t("admin.manageTabAccount") },
    ...(isAdmin
      ? [
          { id: "hosts", label: t("admin.manageTabHosts") },
          { id: "credentials", label: t("admin.manageTabCredentials") },
          ...pluginTabs.map((entry) => ({
            id: `plugin:${entry.actionId}`,
            label: t(entry.titleKey),
          })),
        ]
      : []),
    { id: "access", label: t("admin.manageTabAccess") },
    ...(canManageSessions
      ? [{ id: "sessions", label: t("admin.manageTabSessions") }]
      : []),
    ...(canManage ? [{ id: "danger", label: t("admin.manageTabDanger") }] : []),
  ];

  const locked = (
    <Muted>{t("admin.dataLockedNotice", { username: user.username })}</Muted>
  );
  const PluginView = pluginTab?.component;

  return (
    <SubPage
      onBack={onBack}
      backLabel={t("admin.backToUsers")}
      title={user.displayName || user.username}
      status={
        <>
          {user.isAdmin && (
            <Badge variant="accent">{t("admin.adminBadge")}</Badge>
          )}
          {user.disabled && (
            <Badge variant="error">
              {user.disabledReason === "pending_approval"
                ? t("admin.pendingBadge")
                : t("admin.disabledBadge")}
            </Badge>
          )}
          {!unlocked && (
            <Badge variant="warn">{t("admin.dataLockedBadge")}</Badge>
          )}
        </>
      }
    >
      <PlaceBody>
        <TabStrip tabs={tabs} activeTab={tab} onTabChange={setTab} />
        {tab === "account" && (
          <UserAccount
            user={user}
            roles={roles}
            isAdmin={isAdmin}
            onChange={onChange}
            onGone={onDeleted}
          />
        )}
        {(tab === "hosts" || tab === "credentials") &&
          (unlocked ? (
            <UserData
              key={tab}
              user={user}
              kind={tab}
              onOpenHostTab={onOpenHostTab}
            />
          ) : (
            locked
          ))}
        {PluginView && (unlocked ? <PluginView user={user} /> : locked)}
        {tab === "access" && <AccessReview roles={roles} userId={user.id} />}
        {canManageSessions && tab === "sessions" && (
          <>
            <UserSessions user={user} />
            <Block
              title={t("settings.account.loginHistory")}
              description={t("settings.account.loginHistoryHint")}
            >
              <LoginHistory userId={user.id} />
            </Block>
          </>
        )}
        {canManage && tab === "danger" && (
          <DeleteUser user={user} isAdmin={isAdmin} onDeleted={onDeleted} />
        )}
      </PlaceBody>
    </SubPage>
  );
}
