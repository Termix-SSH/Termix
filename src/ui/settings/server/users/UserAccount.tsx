import { formatDateTime } from "@/lib/format";
import { usePermissions } from "@/hooks/use-permissions";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { refusedPasswordText, usePasswordRules } from "@/auth/password-rules";
import { Badge } from "@/components/badge";
import { Button, AddButton } from "@/components/button";
import { FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { ListRow } from "@/components/list";
import { PasswordInput } from "@/components/password-input";
import { Switch } from "@/components/switch";
import { KeyIcon, TrashIcon } from "@/components/icons";
import { useConfirm } from "@/components/surface/surface-hooks";
import {
  adminExportUserData,
  adminResetUserPassword,
  deleteApiKey,
  getApiKeys,
  isAdminHoldTicket,
  makeUserAdmin,
  removeAdminStatus,
  type ApiKey,
} from "@/api/user-management-api";
import {
  assignRoleToUser,
  getUserRoles,
  removeRoleFromUser,
} from "@/api/rbac-api";
import type { Role, UserRole } from "@/api/types";
import {
  getUserSecondFactors,
  resetUserSecondFactors,
  type UserSecondFactorSummary,
} from "@/api/auth-methods-api";
import { pluginKey } from "@/lib/plugin-i18n";
import { roleLabel } from "@/lib/role-label";
import {
  adminUpdateUserProfile,
  disableUser,
  enableUser,
} from "@/api/user-lifecycle-api";
import { NewApiKeyForm } from "../../you/NewApiKeyForm";
import { ToolbarSelect } from "@/components/panel-layout";
import { Block, LoadFailed, Muted } from "../../parts";
import { LinkedLogin } from "./LinkedLogin";
import { type AdminUser } from "./shared";
import { saveBlob } from "@/settings/server/users/admin-user";
import { rolePermissions } from "@/settings/server/users/role-permissions";
import { useSettings } from "../../context";
import { apiErrorMessage } from "@/lib/error-message";

interface Props {
  user: AdminUser;
  roles: Role[];
  /** Full admin, not a delegated one. */
  isAdmin: boolean;
  onChange: (changes: Partial<AdminUser>) => void;
  onGone?: () => void;
}

function Status({ user, onChange }: Props) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [saving, setSaving] = React.useState(false);
  const pending = user.disabledReason === "pending_approval";

  const set = async (disabled: boolean) => {
    if (disabled) {
      const ok = await confirm({
        title: t("admin.disableUserConfirm", { username: user.username }),
        confirmLabel: t("admin.disableUser"),
      });
      if (!ok) return;
    }
    setSaving(true);
    try {
      if (disabled) await disableUser(user.id);
      else await enableUser(user.id);
      onChange({ disabled, disabledReason: disabled ? "admin" : null });
      toast.success(
        disabled
          ? t("admin.userDisabled", { username: user.username })
          : pending
            ? t("admin.userApproved", { username: user.username })
            : t("admin.userEnabled", { username: user.username }),
      );
    } catch (error) {
      toast.error(apiErrorMessage(error, t("admin.userStatusFailed")));
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormRow
      label={t("admin.accountStatusTitle")}
      hint={
        user.lastLoginAt
          ? t("admin.lastLogin", {
              time: formatDateTime(user.lastLoginAt),
            })
          : undefined
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-normal">
          {user.disabled
            ? pending
              ? t("admin.accountStatusPending")
              : t("admin.accountStatusDisabled")
            : t("admin.accountStatusActive")}
        </span>
        {user.disabled ? (
          <Button disabled={saving} onClick={() => void set(false)}>
            {pending ? t("admin.approveUser") : t("admin.enableUser")}
          </Button>
        ) : (
          <Button
            variant="danger"
            disabled={saving}
            onClick={() => void set(true)}
          >
            {t("admin.disableUser")}
          </Button>
        )}
      </div>
    </FormRow>
  );
}

function Profile({ user, onChange }: Props) {
  const { t } = useTranslation();
  const [name, setName] = React.useState(user.displayName ?? "");
  const [email, setEmail] = React.useState(user.email ?? "");
  const [saving, setSaving] = React.useState(false);
  const save = async () => {
    setSaving(true);
    try {
      await adminUpdateUserProfile(user.id, {
        displayName: name.trim() || null,
        email: email.trim() || null,
      });
      onChange({
        displayName: name.trim() || null,
        email: email.trim().toLowerCase() || null,
      });
      toast.success(t("admin.profileSaved"));
    } catch (error) {
      toast.error(apiErrorMessage(error, t("admin.profileSaveFailed")));
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <FormRow label={t("admin.displayName")}>
        <Input
          value={name}
          aria-label={t("admin.displayName")}
          placeholder={t("admin.displayNamePlaceholder")}
          onChange={(event) => setName(event.target.value)}
        />
      </FormRow>
      <FormRow label={t("admin.email")}>
        <div className="flex items-center gap-2">
          <Input
            type="email"
            value={email}
            aria-label={t("admin.email")}
            placeholder={t("admin.emailPlaceholder")}
            onChange={(event) => setEmail(event.target.value)}
          />
          <Button busy={saving} onClick={() => void save()}>
            {t("common.save")}
          </Button>
        </div>
      </FormRow>
    </>
  );
}

function ResetPassword({ user }: { user: AdminUser }) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const { minLength } = usePasswordRules();
  const [password, setPassword] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const reset = async (wipe = false): Promise<void> => {
    if (password.length < minLength) {
      toast.error(t("admin.createUserPasswordTooShort", { min: minLength }));
      return;
    }
    setBusy(true);
    try {
      const answer = await adminResetUserPassword(user.id, password, wipe);
      setPassword("");
      toast.success(
        answer.dataWiped
          ? t("admin.resetPasswordSuccessWiped")
          : t("admin.resetPasswordSuccess"),
      );
    } catch (error) {
      const code = (error as { response?: { data?: { code?: string } } })
        .response?.data?.code;
      if (code === "DATA_WIPE_REQUIRED") {
        setBusy(false);
        const ok = await confirm({
          title: t("admin.resetPasswordConfirmWipe", {
            username: user.username,
          }),
        });
        if (ok) return reset(true);
      } else {
        toast.error(
          refusedPasswordText(error, t) ??
            apiErrorMessage(error, t("admin.resetPasswordFailed")),
        );
      }
    } finally {
      setBusy(false);
    }
  };
  if (user.isExternal && !user.passwordHash)
    return (
      <FormRow label={t("admin.resetPasswordTitle")}>
        <Muted>{t("admin.resetPasswordExternalOnly")}</Muted>
      </FormRow>
    );
  return (
    <FormRow label={t("admin.resetPasswordTitle")}>
      <div className="flex items-center gap-2">
        <PasswordInput
          value={password}
          aria-label={t("admin.resetPasswordTitle")}
          placeholder={t("admin.resetPasswordPlaceholder")}
          onChange={(event) => setPassword(event.target.value)}
        />
        <Button busy={busy} disabled={!password} onClick={() => void reset()}>
          {t("admin.resetPasswordBtn")}
        </Button>
      </div>
    </FormRow>
  );
}

export function SecondFactors({
  user,
  onChange,
  canManage,
}: Pick<Props, "user" | "onChange"> & { canManage: boolean }) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [factors, setFactors] = React.useState<
    UserSecondFactorSummary[] | null
  >(null);
  const [failed, setFailed] = React.useState(false);
  const load = React.useCallback(() => {
    setFailed(false);
    getUserSecondFactors(user.id)
      .then(setFactors)
      .catch(() => setFailed(true));
  }, [user.id]);
  React.useEffect(load, [load]);
  const reset = async () => {
    const ok = await confirm({
      title: t("admin.resetSecondFactorsConfirm", { username: user.username }),
    });
    if (!ok) return;
    try {
      await resetUserSecondFactors(user.id);
      toast.success(t("admin.secondFactorsResetSuccess"));
      onChange({ secondFactorEnabled: false });
      load();
    } catch (error) {
      toast.error(apiErrorMessage(error, t("admin.secondFactorsResetFailed")));
    }
  };
  const label = (factor: UserSecondFactorSummary) =>
    factor.labelKey
      ? t(
          factor.pluginId === "core"
            ? factor.labelKey
            : pluginKey(factor.pluginId, factor.labelKey),
          { defaultValue: factor.factorId },
        )
      : factor.factorId;
  return (
    <FormRow label={t("admin.secondFactorsSectionTitle")}>
      <div className="flex flex-wrap items-center gap-2">
        {failed && <LoadFailed onRetry={load} />}
        {!failed && factors?.length === 0 && (
          <Muted>{t("admin.secondFactorsNone")}</Muted>
        )}
        {factors?.map((factor) => (
          <Badge
            key={`${factor.pluginId}:${factor.factorId}`}
            variant={factor.available ? "neutral" : "warn"}
            title={
              factor.available ? undefined : t("admin.secondFactorUnavailable")
            }
          >
            {label(factor)}
          </Badge>
        ))}
        {canManage && !!factors?.length && (
          <Button variant="danger" onClick={() => void reset()}>
            {t("admin.resetSecondFactors")}
          </Button>
        )}
      </div>
    </FormRow>
  );
}

function Roles({
  user,
  roles,
  isAdmin,
  onChange,
  canManage,
}: Props & { canManage: boolean }) {
  const { t } = useTranslation();
  const { username: me } = useSettings();
  const { has } = usePermissions();
  const [mine, setMine] = React.useState<UserRole[]>([]);
  const [failed, setFailed] = React.useState(false);
  const load = React.useCallback(() => {
    setFailed(false);
    getUserRoles(user.id)
      .then(({ roles: list }) => setMine(list))
      .catch(() => setFailed(true));
  }, [user.id]);
  React.useEffect(load, [load]);

  const toggleAdmin = async (on: boolean) => {
    try {
      if (!on) await removeAdminStatus(user.id);
      else {
        const answer = await makeUserAdmin(user.id);
        if (isAdminHoldTicket(answer)) {
          toast.info(t("admin.changeHeld", { minutes: answer.minutes }));
          return;
        }
      }
      onChange({ isAdmin: on });
    } catch (error) {
      toast.error(apiErrorMessage(error, t("admin.updateAdminStatusFailed")));
    }
  };

  const add = async (role: Role) => {
    try {
      await assignRoleToUser(user.id, role.id);
      setMine((list) => [
        ...list,
        {
          userId: user.id,
          roleId: role.id,
          roleName: role.name,
          roleDisplayName: role.displayName,
          grantedBy: "",
          grantedByUsername: "",
          grantedAt: new Date().toISOString(),
        },
      ]);
    } catch (error) {
      toast.error(apiErrorMessage(error, t("admin.assignRoleFailed")));
    }
  };
  const remove = async (roleId: number) => {
    try {
      await removeRoleFromUser(user.id, roleId);
      setMine((list) => list.filter((entry) => entry.roleId !== roleId));
    } catch (error) {
      toast.error(apiErrorMessage(error, t("admin.removeRoleFailed")));
    }
  };
  // Nobody but an admin gives themselves a role, or one with rights they lack.
  const ownAccount = !isAdmin && user.username === me;
  const free = ownAccount
    ? []
    : roles.filter(
        (role) =>
          !role.isSystem &&
          !mine.some((entry) => entry.roleId === role.id) &&
          rolePermissions(role).every(has),
      );

  return (
    <>
      {isAdmin && (
        <FormRow
          label={t("admin.userAdminAccess")}
          hint={t("admin.userAdminAccessDesc")}
        >
          <Switch
            checked={user.isAdmin}
            aria-label={t("admin.userAdminAccess")}
            onCheckedChange={(on) => void toggleAdmin(on)}
          />
        </FormRow>
      )}
      <FormRow
        label={t("admin.userRoles")}
        hint={canManage && ownAccount ? t("admin.ownRoles") : undefined}
      >
        <div className="flex flex-wrap items-center gap-2">
          {mine.map((entry) => {
            const system =
              roles.find((role) => role.id === entry.roleId)?.isSystem ?? false;
            return (
              <Badge key={entry.roleId}>
                {roleLabel(t, entry.roleDisplayName)}
                {canManage && !system && (
                  <button
                    type="button"
                    aria-label={t("common.remove")}
                    title={t("common.remove")}
                    className="text-fg-dim hover:text-fg"
                    onClick={() => void remove(entry.roleId)}
                  >
                    <TrashIcon />
                  </button>
                )}
              </Badge>
            );
          })}
          {failed && <LoadFailed onRetry={load} />}
          {canManage && !failed && free.length > 0 && (
            <ToolbarSelect<string>
              label={t("admin.addRole")}
              value=""
              onChange={(id) => {
                const role = free.find((entry) => String(entry.id) === id);
                if (role) void add(role);
              }}
              options={[
                { value: "", label: t("admin.addRole") },
                ...free.map((role) => ({
                  value: String(role.id),
                  label: roleLabel(t, role.displayName),
                })),
              ]}
            />
          )}
          {!failed && !mine.length && (!canManage || !free.length) && (
            <Muted>{t("admin.noCustomRoles")}</Muted>
          )}
        </div>
      </FormRow>
    </>
  );
}

function Keys({ user }: { user: AdminUser }) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [keys, setKeys] = React.useState<ApiKey[] | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [adding, setAdding] = React.useState(false);
  const load = React.useCallback(() => {
    setFailed(false);
    getApiKeys(user.id)
      .then(({ apiKeys }) =>
        // An older linked server answers with everyone's.
        setKeys(apiKeys.filter((key) => key.userId === user.id)),
      )
      .catch(() => setFailed(true));
  }, [user.id]);
  React.useEffect(load, [load]);
  const revoke = async (key: ApiKey) => {
    const ok = await confirm({
      title: t("admin.revokeKeyConfirm", { name: key.name }),
      confirmLabel: t("admin.revokeKey"),
    });
    if (!ok) return;
    try {
      await deleteApiKey(key.id);
      setKeys((list) => list?.filter((entry) => entry.id !== key.id) ?? null);
    } catch (error) {
      toast.error(apiErrorMessage(error, t("admin.apiKeyDeleteFailed")));
    }
  };
  return (
    <Block title={t("admin.manageApiKeys")}>
      {adding ? (
        <NewApiKeyForm
          userId={user.id}
          onCreated={load}
          onDone={() => setAdding(false)}
        />
      ) : (
        <AddButton
          className="w-fit"
          onClick={() => setAdding(true)}
          label={t("admin.createKey")}
        />
      )}
      {failed && <LoadFailed onRetry={load} />}
      {!failed && keys?.length === 0 && (
        <Muted>{t("admin.noApiKeysForUser")}</Muted>
      )}
      <div className="flex flex-col gap-2">
        {keys?.map((key) => (
          <ListRow
            boxed
            key={key.id}
            icon={<KeyIcon />}
            title={key.name}
            detail={`${key.tokenPrefix}...`}
            menu={[
              {
                id: "revoke",
                label: t("admin.revokeKey"),
                icon: <TrashIcon />,
                danger: true,
                onSelect: () => void revoke(key),
              },
            ]}
          />
        ))}
      </div>
    </Block>
  );
}

function Export({ user }: { user: AdminUser }) {
  const { t } = useTranslation();
  const [busy, setBusy] = React.useState(false);
  const unlocked = user.dataUnlocked !== false;
  const run = async () => {
    setBusy(true);
    try {
      const data = await adminExportUserData(user.id);
      saveBlob(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
        `termix-user-${user.username}-export.json`,
      );
      toast.success(t("admin.exportUserDataSuccess"));
    } catch (error) {
      toast.error(apiErrorMessage(error, t("admin.exportUserDataFailed")));
    } finally {
      setBusy(false);
    }
  };
  return (
    <FormRow
      label={t("admin.exportUserData")}
      hint={
        unlocked
          ? t("admin.exportUserDataDesc")
          : t("admin.dataLockedNotice", { username: user.username })
      }
    >
      <Button busy={busy} disabled={!unlocked} onClick={() => void run()}>
        {t("admin.export")}
      </Button>
    </FormRow>
  );
}

/** The Account tab of one user: state, profile, sign in, roles and keys. */
export function UserAccount(props: Props) {
  const { t } = useTranslation();
  const { has } = usePermissions();
  const above = !!props.user.aboveCaller;
  const canManage = props.isAdmin || (has("admin.users.manage") && !above);
  const canManageRoles = props.isAdmin || (has("admin.roles.manage") && !above);
  return (
    <>
      <Block title={t("admin.manageTabAccount")}>
        {above && (
          <Muted>
            {t("admin.accountAbove", { username: props.user.username })}
          </Muted>
        )}
        {canManage && <Status {...props} />}
        {canManage && <Profile {...props} />}
        {canManage && <ResetPassword user={props.user} />}
        <SecondFactors {...props} canManage={canManage} />
        {props.isAdmin && <LinkedLogin {...props} onMerged={props.onGone} />}
      </Block>
      <Block title={t("admin.userRoles")}>
        <Roles {...props} canManage={canManageRoles} />
      </Block>
      {props.isAdmin && (
        <>
          <Keys user={props.user} />
          <Block title={t("admin.exportUserData")}>
            <Export user={props.user} />
          </Block>
        </>
      )}
    </>
  );
}
