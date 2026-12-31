import { formatDateTime } from "@/lib/format";
import { useCallback, useEffect, useState } from "react";
import { UserAvatar } from "@/components/user-avatar";
import { Button } from "@/components/button";
import { ErrorLine, FormActions, FormRow } from "@/components/form-row";
import { SectionCard } from "@/components/section-card";
import { ListCard, ListRow } from "@/components/list";
import { LoadingState } from "@/components/loading-state";
import { ShareRecipients } from "../hosts/ShareRecipients";
import { toggleTarget } from "@/hosts/toggle-target";
import { InlineView } from "@/components/surface/surface-scope";
import { useConfirm } from "@/components/surface/surface-hooks";
import { Input } from "@/components/input";
import { Select } from "@/components/select";
import {
  getCredentialAccess,
  getRoles,
  revokeCredentialAccess,
  shareCredential,
  type CredentialPermissionLevel,
  type ShareTarget,
} from "@/api/rbac-api";
import { getUserInfo } from "@/api/auth-api";
import { getUserList } from "@/api/user-management-api";
import type { AccessRecord } from "@/api/types";
import { type Credential } from "@/types/ui-types";
import { getErrorMessage } from "@/lib/error-message";
import { roleLabel } from "@/lib/role-label";
import { useTranslation } from "@/app-api";
import { toast } from "sonner";
import { usePermissions } from "@/hooks/use-permissions";
import {
  ChecklistIcon,
  PeopleIcon,
  ShareAndroidIcon,
  ShieldIcon,
} from "@/components/icons";

const PERMISSION_LEVELS: CredentialPermissionLevel[] = ["use", "manage"];

const LEVEL_KEYS: Record<
  CredentialPermissionLevel,
  { label: string; description: string }
> = {
  use: {
    label: "credentials.share.levelUse",
    description: "credentials.share.levelUseDesc",
  },
  manage: {
    label: "credentials.share.levelManage",
    description: "credentials.share.levelManageDesc",
  },
};

const EXPIRY_PRESETS = [
  { key: "never", hours: null },
  { key: "oneHour", hours: 1 },
  { key: "oneDay", hours: 24 },
  { key: "sevenDays", hours: 24 * 7 },
  { key: "thirtyDays", hours: 24 * 30 },
  { key: "custom", hours: undefined },
] as const;

type ExpiryPresetKey = (typeof EXPIRY_PRESETS)[number]["key"];

function levelOf(record: AccessRecord): CredentialPermissionLevel {
  return record.permissionLevel === "manage" ? "manage" : "use";
}

export function CredentialShareModal({
  credential,
  onClose,
}: {
  credential: Credential | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [search, setSearch] = useState("");
  const [shareUsers, setShareUsers] = useState<
    { id: string; username: string }[]
  >([]);
  const [shareRoles, setShareRoles] = useState<
    { id: number; name: string; displayName?: string }[]
  >([]);
  const [selectedUserIds, setSelectedUserIds] = useState<Set<string>>(
    new Set(),
  );
  const [selectedRoleIds, setSelectedRoleIds] = useState<Set<number>>(
    new Set(),
  );
  const [permissionLevel, setPermissionLevel] =
    useState<CredentialPermissionLevel>("use");
  const [expiryPreset, setExpiryPreset] = useState<ExpiryPresetKey>("never");
  const [customHours, setCustomHours] = useState("");
  const [accessList, setAccessList] = useState<AccessRecord[]>([]);
  const { has, loaded: rightsLoaded } = usePermissions();
  const mayShare = !rightsLoaded || has("credentials.share");
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [submitting, setSubmitting] = useState(false);

  const credentialId = credential ? Number(credential.id) : null;

  const refreshAccessList = useCallback(async () => {
    if (!credentialId) return;
    setAccessList((await getCredentialAccess(credentialId)).access ?? []);
  }, [credentialId]);

  useEffect(() => {
    setSearch("");
    setSelectedUserIds(new Set());
    setSelectedRoleIds(new Set());
    setPermissionLevel("use");
    setExpiryPreset("never");
    setCustomHours("");
    setAccessList([]);
    setLoadState("loading");
    if (!credentialId) return;
    let cancelled = false;
    Promise.all([
      getCredentialAccess(credentialId),
      getUserList(),
      getRoles(),
      getUserInfo(),
    ])
      .then(([accessRes, usersRes, rolesRes, me]) => {
        if (cancelled) return;
        setAccessList(accessRes.access ?? []);
        setShareUsers(
          (usersRes.users ?? [])
            .map((u) => ({
              id: String(u.userId),
              username: u.username,
            }))
            .filter((u) => u.id !== String(me?.userId)),
        );
        setShareRoles(
          (rolesRes.roles ?? [])
            .filter((r) => !r.isSystem)
            .map((r) => ({
              id: Number(r.id),
              name: r.name,
              displayName: r.displayName,
            })),
        );
        setLoadState("ready");
      })
      .catch(() => {
        if (!cancelled) setLoadState("error");
      });
    return () => {
      cancelled = true;
    };
  }, [credentialId]);

  const selectedCount = selectedUserIds.size + selectedRoleIds.size;

  const durationHours = (() => {
    if (expiryPreset === "never") return undefined;
    if (expiryPreset === "custom") {
      const hours = Number(customHours);
      return Number.isFinite(hours) && hours > 0 ? hours : undefined;
    }
    return (
      EXPIRY_PRESETS.find((p) => p.key === expiryPreset)?.hours ?? undefined
    );
  })();

  async function handleShare() {
    if (!credentialId || selectedCount === 0) return;
    const targets: ShareTarget[] = [
      ...Array.from(selectedUserIds, (id) => ({ type: "user" as const, id })),
      ...Array.from(selectedRoleIds, (id) => ({ type: "role" as const, id })),
    ];
    setSubmitting(true);
    try {
      await shareCredential(
        credentialId,
        targets,
        permissionLevel,
        durationHours,
      );
      await refreshAccessList();
      setSelectedUserIds(new Set());
      setSelectedRoleIds(new Set());
      toast.success(t("credentials.share.shared"));
    } catch (e) {
      toast.error(getErrorMessage(e));
    } finally {
      setSubmitting(false);
    }
  }

  // No update route for credential grants, so re-share with the time left.
  async function handleLevelChange(
    record: AccessRecord,
    level: CredentialPermissionLevel,
  ) {
    if (!credentialId || levelOf(record) === level) return;
    const target: ShareTarget | null =
      record.targetType === "role" && record.roleId != null
        ? { type: "role", id: Number(record.roleId) }
        : record.userId
          ? { type: "user", id: String(record.userId) }
          : null;
    if (!target) return;
    let remainingHours: number | undefined;
    if (record.expiresAt) {
      remainingHours =
        (new Date(record.expiresAt).getTime() - Date.now()) / 3_600_000;
      if (remainingHours <= 0) {
        toast.error(t("hosts.sharing.accessUpdateFailed"));
        return;
      }
    }
    try {
      await shareCredential(credentialId, [target], level, remainingHours);
      await refreshAccessList();
      toast.success(t("hosts.sharing.accessUpdated"));
    } catch {
      toast.error(t("hosts.sharing.accessUpdateFailed"));
    }
  }

  async function handleRevoke(record: AccessRecord) {
    if (!credentialId) return;
    const who =
      record.username ??
      roleLabel(t, record.roleDisplayName) ??
      record.roleName ??
      "";
    const ok = await confirm({
      title: t("sharing.revokeConfirm", { name: who }),
      confirmLabel: t("sharing.revoke"),
    });
    if (!ok) return;
    try {
      await revokeCredentialAccess(credentialId, record.id);
      setAccessList((prev) => prev.filter((entry) => entry.id !== record.id));
      toast.success(t("credentials.share.accessRevoked"));
    } catch (e) {
      toast.error(getErrorMessage(e));
    }
  }

  const permissionOptions = PERMISSION_LEVELS.map((level) => ({
    value: level,
    label: t(LEVEL_KEYS[level].label),
  }));

  return (
    <InlineView
      open={!!credential}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      icon={<ShareAndroidIcon />}
      title={t("credentials.share.title", { name: credential?.name ?? "" })}
    >
      {loadState === "loading" && <LoadingState />}
      {loadState === "error" && (
        <ErrorLine>{t("hosts.sharing.loadError")}</ErrorLine>
      )}
      {loadState === "ready" && (
        <>
          {!mayShare && (
            <p className="px-3 text-normal text-fg-dim">
              {t("hosts.sharing.noRight")}
            </p>
          )}
          {mayShare && (
            <SectionCard
              title={t("hosts.sharing.shareWithSection")}
              icon={<PeopleIcon />}
              help={{ core: "sharing" }}
            >
              <p className="text-small text-fg-dim">
                {t("credentials.share.description")}
              </p>
              <ShareRecipients
                users={shareUsers}
                roles={shareRoles.map((role) => ({
                  ...role,
                  label: roleLabel(t, role.displayName || role.name),
                }))}
                selectedUsers={selectedUserIds}
                selectedRoles={selectedRoleIds}
                search={search}
                onSearch={setSearch}
                onUserToggle={(id) =>
                  setSelectedUserIds((previous) => toggleTarget(previous, id))
                }
                onRoleToggle={(id) =>
                  setSelectedRoleIds((previous) => toggleTarget(previous, id))
                }
              />
              <FormRow
                label={t("hosts.sharing.permissionLevelLabel")}
                hint={t(LEVEL_KEYS[permissionLevel].description)}
              >
                <Select
                  aria-label={t("hosts.sharing.permissionLevelLabel")}
                  value={permissionLevel}
                  options={permissionOptions}
                  onValueChange={(value) =>
                    setPermissionLevel(value as CredentialPermissionLevel)
                  }
                />
              </FormRow>
              <FormRow label={t("hosts.sharing.expiryLabel")}>
                <Select
                  aria-label={t("hosts.sharing.expiryLabel")}
                  value={expiryPreset}
                  onValueChange={(value) =>
                    setExpiryPreset(value as ExpiryPresetKey)
                  }
                  options={EXPIRY_PRESETS.map(({ key }) => ({
                    value: key,
                    label: t(`hosts.sharing.expiry.${key}`),
                  }))}
                />
              </FormRow>
              {expiryPreset === "custom" && (
                <FormRow label={t("hosts.sharing.customHoursPlaceholder")}>
                  <Input
                    type="number"
                    min={0}
                    step="any"
                    autoFocus
                    value={customHours}
                    onChange={(event) => setCustomHours(event.target.value)}
                  />
                </FormRow>
              )}
              <FormActions>
                <Button
                  variant="primary"
                  busy={submitting}
                  disabled={
                    selectedCount === 0 ||
                    submitting ||
                    (expiryPreset === "custom" && !durationHours)
                  }
                  onClick={() => void handleShare()}
                >
                  <ShareAndroidIcon />
                  {selectedCount > 0
                    ? t("hosts.sharing.shareWithCount", {
                        count: selectedCount,
                      })
                    : t("hosts.sharing.shareButton")}
                </Button>
              </FormActions>
            </SectionCard>
          )}

          <SectionCard
            title={t("hosts.sharing.currentAccess")}
            icon={<ChecklistIcon />}
          >
            {accessList.length === 0 ? (
              <p className="text-small text-fg-dim">
                {t("credentials.share.noAccessEntries")}
              </p>
            ) : (
              accessList.map((record) => {
                const name =
                  record.username ??
                  roleLabel(t, record.roleDisplayName) ??
                  record.roleName ??
                  record.userId ??
                  record.roleId;
                const expires = record.expiresAt
                  ? new Date(record.expiresAt)
                  : null;
                const expired =
                  expires !== null && expires.getTime() < Date.now();
                return (
                  <ListCard key={record.id}>
                    <ListRow
                      title={name}
                      icon={
                        record.targetType === "user" ? (
                          <UserAvatar userId={record.userId} />
                        ) : (
                          <ShieldIcon />
                        )
                      }
                      className="h-auto min-h-row flex-wrap py-1 pointer-coarse:h-auto"
                      actions={
                        <div className="flex items-center gap-1">
                          <Select
                            aria-label={t("hosts.sharing.permissionLevelLabel")}
                            value={levelOf(record)}
                            disabled={!mayShare}
                            options={permissionOptions}
                            onValueChange={(value) =>
                              void handleLevelChange(
                                record,
                                value as CredentialPermissionLevel,
                              )
                            }
                          />
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-error"
                            onClick={() => void handleRevoke(record)}
                          >
                            {t("hosts.sharing.revoke")}
                          </Button>
                        </div>
                      }
                    />
                    <div className="flex flex-wrap items-center gap-x-3 px-3 py-2 text-small text-fg-dim">
                      <span>
                        {t("hosts.sharing.grantedBy")}{" "}
                        {record.grantedByUsername || "?"}
                      </span>
                      <span className={expired ? "text-error" : undefined}>
                        {t("hosts.sharing.expires")}{" "}
                        {expired
                          ? t("hosts.sharing.expired")
                          : ((expires && formatDateTime(expires)) ??
                            t("hosts.sharing.never"))}
                      </span>
                    </div>
                  </ListCard>
                );
              })
            )}
          </SectionCard>
        </>
      )}
    </InlineView>
  );
}
