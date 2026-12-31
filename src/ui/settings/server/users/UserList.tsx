import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { refusedPasswordText, usePasswordRules } from "@/auth/password-rules";
import { UserAvatar } from "@/components/user-avatar";
import { Badge } from "@/components/badge";
import { Button, IconButton, AddButton } from "@/components/button";
import { GearIcon, SyncIcon, TrashIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { ListRow } from "@/components/list";
import { PasswordInput } from "@/components/password-input";
import { SearchBox } from "@/components/search-box";
import { ToolbarSelect } from "@/components/panel-layout";
import { useConfirm } from "@/components/surface/surface-hooks";
import { adminCreateUser } from "@/api/auth-api";
import { deleteUser, getUserList } from "@/api/user-management-api";
import { type UserStatusFilter } from "@/api/user-lifecycle-api";
import { LoadFailed, Muted, PlaceLoading, SettingRow } from "../../parts";
import { Pager, type AdminUser } from "./shared";
import { toAdminUser } from "@/settings/server/users/admin-user";
import { apiErrorMessage } from "@/lib/error-message";

const PAGE_SIZE = 25;
const ALL = "all";

function NewUser({ onDone }: { onDone: (created: boolean) => void }) {
  const { t } = useTranslation();
  const { minLength } = usePasswordRules();
  const [name, setName] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const create = async () => {
    if (!name.trim() || !password.trim()) {
      toast.error(t("admin.createUserRequired"));
      return;
    }
    if (password.length < minLength) {
      toast.error(t("admin.createUserPasswordTooShort", { min: minLength }));
      return;
    }
    setBusy(true);
    try {
      await adminCreateUser(name.trim(), password);
      toast.success(t("admin.createUserSuccess", { username: name.trim() }));
      onDone(true);
    } catch (error) {
      toast.error(
        refusedPasswordText(error, t) ??
          apiErrorMessage(error, t("admin.createUserFailed")),
      );
    } finally {
      setBusy(false);
    }
  };
  const enter = (event: React.KeyboardEvent) => {
    if (event.key === "Enter") void create();
  };
  return (
    <div className="flex flex-col gap-2">
      <Muted>{t("admin.createUserDesc")}</Muted>
      <Input
        value={name}
        aria-label={t("admin.createUserUsername")}
        placeholder={t("admin.createUserEnterUsername")}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={enter}
      />
      <PasswordInput
        value={password}
        aria-label={t("admin.createUserPassword")}
        placeholder={t("placeholders.enterPassword")}
        onChange={(event) => setPassword(event.target.value)}
        onKeyDown={enter}
      />
      <Muted>{t("admin.createUserPasswordHint", { min: minLength })}</Muted>
      <div className="flex items-center gap-2">
        <Button variant="primary" busy={busy} onClick={() => void create()}>
          {t("admin.createUserSubmit")}
        </Button>
        <Button variant="ghost" onClick={() => onDone(false)}>
          {t("common.cancel")}
        </Button>
      </div>
    </div>
  );
}

function authLabel(user: AdminUser): string {
  if (user.isExternal && user.passwordHash) return "admin.authTypeDual";
  return user.isExternal ? "admin.authTypeExternal" : "admin.authTypeLocal";
}

/** Every account, paged on the server, with search and a state filter. */
export function UserList({
  canManage,
  onOpen,
  version,
  children,
}: {
  canManage: boolean;
  onOpen: (user: AdminUser) => void;
  /** Bumped by the parent to load again after a change elsewhere. */
  version: number;
  children?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [users, setUsers] = React.useState<AdminUser[] | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [total, setTotal] = React.useState(0);
  const [search, setSearch] = React.useState("");
  const [status, setStatus] = React.useState<string>(ALL);
  const [page, setPage] = React.useState(0);
  const [creating, setCreating] = React.useState(false);
  const [tick, setTick] = React.useState(0);
  const request = React.useRef(0);

  React.useEffect(() => setPage(0), [search, status]);

  React.useEffect(() => {
    const mine = ++request.current;
    const timer = window.setTimeout(
      () => {
        getUserList({
          search: search.trim() || undefined,
          limit: PAGE_SIZE,
          offset: page * PAGE_SIZE,
          ...(status !== ALL ? { status: status as UserStatusFilter } : {}),
        } as Parameters<typeof getUserList>[0])
          .then(({ users: list, total: count }) => {
            if (mine !== request.current) return;
            setFailed(false);
            setUsers(list.map(toAdminUser));
            setTotal(count ?? list.length);
          })
          .catch(() => {
            if (mine === request.current) setFailed(true);
          });
      },
      search ? 250 : 0,
    );
    return () => window.clearTimeout(timer);
  }, [search, status, page, tick, version]);

  const reload = () => setTick((n) => n + 1);

  const remove = async (user: AdminUser) => {
    const ok = await confirm({
      title: t("admin.deleteUserConfirm", { username: user.username }),
      description: t("manage.cannotBeUndone"),
    });
    if (!ok) return;
    try {
      await deleteUser(user.username);
      // The next page moves up by one.
      reload();
      toast.success(t("admin.deleteUserSuccess", { username: user.username }));
    } catch (error) {
      toast.error(apiErrorMessage(error, t("admin.deleteUserFailed")));
    }
  };

  return (
    <SettingRow
      id="users.list"
      label={t("admin.sectionUsers")}
      hint={users ? t("admin.usersCount", { count: total }) : undefined}
      wide
    >
      <div className="flex flex-wrap items-center gap-2">
        {canManage && (
          <AddButton
            variant="primary"
            onClick={() => setCreating(true)}
            label={t("admin.createUser")}
          />
        )}
        <div className="min-w-form-label flex-1">
          <SearchBox
            value={search}
            onChange={setSearch}
            placeholder={t("admin.searchUsers")}
          />
        </div>
        <ToolbarSelect
          label={t("admin.userStatusFilter")}
          value={status}
          onChange={setStatus}
          options={[
            { value: ALL, label: t("admin.userStatusAll") },
            { value: "active", label: t("admin.userStatusActive") },
            { value: "disabled", label: t("admin.userStatusDisabled") },
            { value: "pending", label: t("admin.userStatusPending") },
          ]}
        />
        <IconButton label={t("common.refresh")} onClick={reload}>
          <SyncIcon />
        </IconButton>
      </div>
      {creating && (
        <NewUser
          onDone={(created) => {
            setCreating(false);
            if (created) reload();
          }}
        />
      )}
      {failed && <LoadFailed onRetry={reload} />}
      {!failed && !users && <PlaceLoading />}
      {!failed && users?.length === 0 && (
        <Muted>
          {search || status !== ALL
            ? t("admin.noUsersMatch")
            : t("admin.noUsers")}
        </Muted>
      )}
      <div className="flex flex-col gap-2">
        {users?.map((user) => (
          <ListRow
            boxed
            key={user.id}
            icon={<UserAvatar userId={user.id} />}
            title={user.displayName || user.username}
            detail={user.displayName ? user.username : undefined}
            onSelect={() => onOpen(user)}
            end={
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
                <Badge>{t(authLabel(user))}</Badge>
              </>
            }
            menu={[
              {
                id: "manage",
                label: t("admin.manageUserData"),
                icon: <GearIcon />,
                onSelect: () => onOpen(user),
              },
              ...(canManage && !user.isAdmin && !user.aboveCaller
                ? [
                    {
                      id: "delete",
                      label: t("common.delete"),
                      icon: <TrashIcon />,
                      danger: true,
                      onSelect: () => void remove(user),
                    },
                  ]
                : []),
            ]}
          />
        ))}
      </div>
      <Pager
        page={page}
        pages={Math.max(1, Math.ceil(total / PAGE_SIZE))}
        onPage={setPage}
      />
      {children}
    </SettingRow>
  );
}
