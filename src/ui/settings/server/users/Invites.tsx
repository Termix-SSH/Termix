import "@/i18n/parts/admin";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button, IconButton, AddButton } from "@/components/button";
import { CopyIcon, LinkIcon, TrashIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { ListRow } from "@/components/list";
import { Facts, ToolbarSelect } from "@/components/panel-layout";
import { Switch } from "@/components/switch";
import { useConfirm } from "@/components/surface/surface-scope";
import { copyToClipboard } from "@/lib/clipboard";
import { roleLabel } from "@/lib/role-label";
import type { Role } from "@/main-axios";
import {
  hasUserAdminApi,
  requireUserAdminApi,
  type UserInvite,
} from "../../user-admin-api";
import { Muted, SettingRow } from "../../parts";
import { apiErrorMessage } from "@/lib/error-message";

const EXPIRY_HOURS = ["24", "72", "168", "720"];
const NO_ROLE = "none";

function NewInvite({
  roles,
  isAdmin,
  onCreated,
  onCancel,
}: {
  roles: Role[];
  isAdmin: boolean;
  onCreated: (link: string) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [note, setNote] = React.useState("");
  const [roleId, setRoleId] = React.useState(NO_ROLE);
  const [makeAdmin, setMakeAdmin] = React.useState(false);
  const [maxUses, setMaxUses] = React.useState("1");
  const [hours, setHours] = React.useState("72");
  const [saving, setSaving] = React.useState(false);

  const create = async () => {
    setSaving(true);
    try {
      const api = requireUserAdminApi();
      const created = await api.createUserInvite({
        note: note.trim() || undefined,
        roleIds: roleId !== NO_ROLE ? [Number(roleId)] : [],
        makeAdmin,
        maxUses: Math.max(1, Number(maxUses) || 1),
        expiresInHours: Number(hours),
      });
      onCreated(api.inviteLink(created.token));
    } catch (error) {
      toast.error(apiErrorMessage(error, t("admin.inviteCreateFailed")));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <Input
        value={note}
        aria-label={t("admin.inviteNotePlaceholder")}
        placeholder={t("admin.inviteNotePlaceholder")}
        onChange={(event) => setNote(event.target.value)}
      />
      <div className="flex flex-wrap items-center gap-2">
        <ToolbarSelect
          label={t("admin.inviteRole")}
          value={roleId}
          onChange={setRoleId}
          options={[
            { value: NO_ROLE, label: t("admin.inviteNoRole") },
            ...roles
              .filter((role) => !role.isSystem)
              .map((role) => ({
                value: String(role.id),
                label: roleLabel(t, role.displayName),
              })),
          ]}
        />
        <ToolbarSelect
          label={t("admin.inviteExpires")}
          value={hours}
          onChange={setHours}
          options={EXPIRY_HOURS.map((value) => ({
            value,
            label: t("admin.inviteExpiresIn", {
              count: Math.round(Number(value) / 24),
            }),
          }))}
        />
        <label className="flex items-center gap-2 text-normal text-fg-dim">
          {t("admin.inviteUses")}
          <Input
            type="number"
            min={1}
            max={100}
            value={maxUses}
            className="w-auto"
            onChange={(event) => setMaxUses(event.target.value)}
          />
        </label>
        {isAdmin && (
          <label className="flex items-center gap-2 text-normal">
            <Switch checked={makeAdmin} onCheckedChange={setMakeAdmin} />
            {t("admin.inviteMakeAdmin")}
          </label>
        )}
      </div>
      <div className="flex items-center gap-2">
        <Button
          variant="primary"
          disabled={saving}
          onClick={() => void create()}
        >
          {t("admin.inviteCreate")}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          {t("common.cancel")}
        </Button>
      </div>
    </div>
  );
}

/** Links that let someone make an account, with a role picked ahead. */
export function Invites({
  roles,
  canManage,
  isAdmin,
}: {
  roles: Role[];
  canManage: boolean;
  isAdmin: boolean;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const supported = hasUserAdminApi(
    "listUserInvites",
    "createUserInvite",
    "revokeUserInvite",
    "inviteLink",
  );
  const [invites, setInvites] = React.useState<UserInvite[]>([]);
  const [creating, setCreating] = React.useState(false);
  const [link, setLink] = React.useState<string | null>(null);

  const load = React.useCallback(() => {
    if (!supported) return;
    requireUserAdminApi()
      .listUserInvites()
      .then(setInvites)
      .catch(() => {});
  }, [supported]);
  React.useEffect(load, [load]);

  if (!supported) return null;

  const revoke = async (invite: UserInvite) => {
    const ok = await confirm({
      title: t("admin.inviteRevokeConfirm"),
      confirmLabel: t("admin.inviteRevoke"),
    });
    if (!ok) return;
    try {
      await requireUserAdminApi().revokeUserInvite(invite.id);
      load();
    } catch (error) {
      toast.error(apiErrorMessage(error, t("admin.inviteRevokeFailed")));
    }
  };

  const copy = (text: string) =>
    void copyToClipboard(text).then((ok) => {
      if (ok) toast.success(t("admin.inviteCopied"));
    });

  const roleName = (id: number) => {
    const role = roles.find((entry) => entry.id === id);
    return role ? roleLabel(t, role.displayName) : String(id);
  };

  return (
    <SettingRow
      id="users.invites"
      label={t("admin.sectionInvites")}
      hint={t("admin.invitesDescription")}
      wide
    >
      {canManage && !creating && (
        <AddButton
          className="w-fit"
          onClick={() => setCreating(true)}
          label={t("admin.inviteCreate")}
        />
      )}
      {creating && (
        <NewInvite
          roles={roles}
          isAdmin={isAdmin}
          onCancel={() => setCreating(false)}
          onCreated={(next) => {
            setLink(next);
            setCreating(false);
            load();
          }}
        />
      )}
      {link && (
        <div className="flex flex-col gap-1">
          <Muted>{t("admin.inviteCreatedNotice")}</Muted>
          <div className="flex items-center gap-2">
            <Input readOnly value={link} aria-label={t("admin.inviteCopy")} />
            <IconButton
              label={t("admin.inviteCopy")}
              onClick={() => copy(link)}
            >
              <CopyIcon />
            </IconButton>
          </div>
        </div>
      )}
      <div className="flex flex-col gap-2">
        {invites.map((invite) => (
          <ListRow
            boxed
            key={invite.id}
            icon={<LinkIcon />}
            title={invite.note || t("admin.inviteUntitled")}
            detail={
              <Facts>
                {t(`admin.inviteState_${invite.state}`)}
                {t("admin.inviteUsesOf", {
                  uses: invite.uses,
                  max: invite.maxUses,
                })}
                {invite.makeAdmin ? t("admin.adminBadge") : null}
                {invite.roleIds.map(roleName).join(", ") || null}
                {invite.createdBy}
              </Facts>
            }
            menu={
              canManage && invite.state === "active"
                ? [
                    {
                      id: "revoke",
                      label: t("admin.inviteRevoke"),
                      icon: <TrashIcon />,
                      danger: true,
                      onSelect: () => void revoke(invite),
                    },
                  ]
                : undefined
            }
          />
        ))}
      </div>
    </SettingRow>
  );
}
