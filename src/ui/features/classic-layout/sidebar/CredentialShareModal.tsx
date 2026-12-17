import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/button";
import { InlineView, useConfirm } from "@/components/surface/surface-scope";
import { Input } from "@/components/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { Select2 } from "@/components/select2";
import {
  getCredentialAccess,
  getRoles,
  revokeCredentialAccess,
  shareCredential,
  type CredentialPermissionLevel,
  type ShareTarget,
} from "@/api/rbac-api";
import { getUserInfo, getUserList, type AccessRecord } from "@/main-axios";
import { type Credential } from "@/types/ui-types";
import { getErrorMessage } from "@/lib/error-message";
import { DocsLink } from "@/components/docs-link";
import { roleLabel } from "@/lib/role-label";
import { useTranslation } from "@/app-api";
import { toast } from "sonner";
import {
  CheckIcon,
  ChecklistIcon,
  PeopleIcon,
  PersonIcon,
  SearchIcon,
  ShareAndroidIcon,
  ShieldIcon,
  XIcon,
} from "@/components/icons";

import { kit } from "@/components/kit-looks";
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
  const [targetTab, setTargetTab] = useState<"user" | "role">("user");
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
  const [loadError, setLoadError] = useState(false);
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
    setTargetTab("user");
    setAccessList([]);
    setLoadError(false);
    if (!credentialId) return;

    Promise.all([
      getCredentialAccess(credentialId).catch(() => ({ access: [] })),
      getUserList().catch(() => ({ users: [] })),
      getRoles().catch(() => ({ roles: [] })),
      getUserInfo().catch(() => null),
    ])
      .then(([accessRes, usersRes, rolesRes, me]) => {
        setAccessList(accessRes.access ?? []);
        // Nobody shares a credential with themselves.
        setShareUsers(
          (usersRes.users ?? [])
            .map((u) => ({ id: String(u.userId), username: u.username }))
            .filter((u) => u.id !== me?.userId),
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
      })
      .catch(() => setLoadError(true));
  }, [credentialId]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q
      ? shareUsers.filter((u) => u.username.toLowerCase().includes(q))
      : shareUsers;
  }, [shareUsers, search]);

  const filteredRoles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q
      ? shareRoles.filter(
          (r) =>
            r.name.toLowerCase().includes(q) ||
            (r.displayName ?? "").toLowerCase().includes(q),
        )
      : shareRoles;
  }, [shareRoles, search]);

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

  return (
    <InlineView
      open={!!credential}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      icon={<ShareAndroidIcon className="size-4" />}
      title={t("credentials.share.title", { name: credential?.name ?? "" })}
      bare
    >
      {loadError && (
        <div
          className={`flex items-start gap-2 px-3 py-2 shrink-0 text-small text-error ${kit.errorBottom}`}
        >
          <ShieldIcon className="size-icon shrink-0 mt-0" />
          <div>{t("hosts.sharing.loadError")}</div>
        </div>
      )}

      <div className={`flex flex-col gap-2 p-3 shrink-0 ${kit.lineBottom}`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1 text-small font-strong text-fg-dim">
            <PeopleIcon className="size-icon" />
            {t("hosts.sharing.shareWithSection")}
          </div>
          <DocsLink core="sharing">{t("hosts.docsLink")}</DocsLink>
        </div>

        <p className="text-small text-fg-dim">
          {t("credentials.share.description")}
        </p>

        <div className="flex gap-1">
          {(["user", "role"] as const).map((tab) => (
            <button
              key={tab}
              onClick={() => setTargetTab(tab)}
              className={`flex-1 flex items-center justify-center gap-1 px-2 py-1 text-small font-strong ${kit.lineBox} ${targetTab === tab ? `text-accent ${kit.selected} ${kit.pickedColor}` : `text-fg-dim hover:text-fg ${kit.lineColor}`}`}
            >
              {tab === "user" ? (
                <PersonIcon className="size-3 shrink-0" />
              ) : (
                <ShieldIcon className="size-3 shrink-0" />
              )}
              {tab === "user"
                ? t("hosts.sharing.usersTab")
                : t("hosts.sharing.rolesTab")}
              {tab === "user" && selectedUserIds.size > 0 && (
                <span>({selectedUserIds.size})</span>
              )}
              {tab === "role" && selectedRoleIds.size > 0 && (
                <span>({selectedRoleIds.size})</span>
              )}
            </button>
          ))}
        </div>

        <div className="relative">
          <SearchIcon className="absolute left-2 top-1/2 -translate-y-1/2 size-icon text-fg-dim" />
          <Input
            placeholder={t("hosts.sharing.searchPlaceholder")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-6"
          />
        </div>

        <div
          className={`flex flex-col h-compact-list overflow-y-auto ${kit.lineBox}`}
        >
          {targetTab === "user" &&
            (filteredUsers.length === 0 ? (
              <div className="px-3 py-4 text-small text-fg-dim text-center">
                {t("hosts.sharing.noMatches")}
              </div>
            ) : (
              filteredUsers.map((user) => {
                const isSelected = selectedUserIds.has(user.id);
                return (
                  <button
                    key={user.id}
                    onClick={() =>
                      setSelectedUserIds((prev) => {
                        const next = new Set(prev);
                        if (next.has(user.id)) next.delete(user.id);
                        else next.add(user.id);
                        return next;
                      })
                    }
                    className={`flex items-center gap-2 px-2 py-1 text-small text-left last:border-0 shrink-0 ${kit.lineBottom} ${isSelected ? `text-accent ${kit.selected}` : kit.hover}`}
                  >
                    <div
                      className={`size-icon flex items-center justify-center shrink-0 ${kit.lineBox} ${isSelected ? `${kit.accentFill} ${kit.pickedColor}` : `${kit.content} ${kit.lineColor}`}`}
                    >
                      {isSelected && (
                        <CheckIcon className="size-3 text-accent-fg" />
                      )}
                    </div>
                    <PersonIcon className="size-3 text-fg-dim shrink-0" />
                    <span className="truncate">{user.username}</span>
                  </button>
                );
              })
            ))}
          {targetTab === "role" &&
            (filteredRoles.length === 0 ? (
              <div className="px-3 py-4 text-small text-fg-dim text-center">
                {t("hosts.sharing.noMatches")}
              </div>
            ) : (
              filteredRoles.map((role) => {
                const isSelected = selectedRoleIds.has(role.id);
                return (
                  <button
                    key={role.id}
                    onClick={() =>
                      setSelectedRoleIds((prev) => {
                        const next = new Set(prev);
                        if (next.has(role.id)) next.delete(role.id);
                        else next.add(role.id);
                        return next;
                      })
                    }
                    className={`flex items-center gap-2 px-2 py-1 text-small text-left last:border-0 shrink-0 ${kit.lineBottom} ${isSelected ? `text-accent ${kit.selected}` : kit.hover}`}
                  >
                    <div
                      className={`size-icon flex items-center justify-center shrink-0 ${kit.lineBox} ${isSelected ? `${kit.accentFill} ${kit.pickedColor}` : `${kit.content} ${kit.lineColor}`}`}
                    >
                      {isSelected && (
                        <CheckIcon className="size-3 text-accent-fg" />
                      )}
                    </div>
                    <ShieldIcon className="size-3 text-fg-dim shrink-0" />
                    <span className="truncate">
                      {roleLabel(t, role.displayName || role.name)}
                    </span>
                  </button>
                );
              })
            ))}
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-1 basis-full min-w-0">
            <span className="text-small font-strong text-fg-dim">
              {t("hosts.sharing.permissionLevelLabel")}
            </span>
            <Select2
              value={permissionLevel}
              onChange={(e) =>
                setPermissionLevel(e.target.value as CredentialPermissionLevel)
              }
              className={`h-control w-full px-2 text-small ${kit.content} ${kit.lineBox} ${kit.hover}`}
            >
              {PERMISSION_LEVELS.map((level) => (
                <option key={level} value={level}>
                  {t(LEVEL_KEYS[level].label)}
                </option>
              ))}
            </Select2>
          </div>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className="flex flex-col gap-1 shrink-0">
                <span className="text-small font-strong text-fg-dim text-left">
                  {t("hosts.sharing.expiryLabel")}
                </span>
                <span
                  className={`h-control flex items-center justify-center px-2 text-small whitespace-nowrap ${kit.lineBox} ${kit.hover}`}
                >
                  {t(`hosts.sharing.expiry.${expiryPreset}`)}
                </span>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="text-small">
              {EXPIRY_PRESETS.map((preset) => (
                <DropdownMenuItem
                  key={preset.key}
                  onClick={() => setExpiryPreset(preset.key)}
                >
                  {expiryPreset === preset.key ? (
                    <CheckIcon className="size-3 mr-1" />
                  ) : (
                    <span className="size-3 mr-1" />
                  )}
                  {t(`hosts.sharing.expiry.${preset.key}`)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          <Button
            variant="outline"
            className={`h-control shrink-0 text-accent hover:text-accent ${kit.pickedColor} ${kit.hoverSelected}`}
            disabled={
              selectedCount === 0 ||
              submitting ||
              (expiryPreset === "custom" && !durationHours)
            }
            onClick={handleShare}
          >
            <ShareAndroidIcon className="size-icon mr-1" />
            {selectedCount > 0
              ? t("hosts.sharing.shareWithCount", { count: selectedCount })
              : t("hosts.sharing.shareButton")}
          </Button>
        </div>

        <p className="text-small text-fg-dim">
          {t(LEVEL_KEYS[permissionLevel].description)}
        </p>

        {expiryPreset === "custom" && (
          <Input
            type="number"
            autoFocus
            placeholder={t("hosts.sharing.customHoursPlaceholder")}
            value={customHours}
            onChange={(e) => setCustomHours(e.target.value)}
            className="number-plain [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
          />
        )}
      </div>

      <div className="flex flex-col flex-1 min-h-0">
        <div
          className={`flex items-center gap-1 px-3 py-2 shrink-0 text-small font-strong text-fg-dim ${kit.lineBottom}`}
        >
          <ChecklistIcon className="size-icon" />
          {t("hosts.sharing.currentAccess")}
          {accessList.length > 0 && (
            <span className="text-fg-dim">({accessList.length})</span>
          )}
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto">
          {accessList.length === 0 && (
            <div className="px-3 py-6 text-small text-fg-dim text-center">
              {t("credentials.share.noAccessEntries")}
            </div>
          )}
          {accessList.map((record) => {
            const expired =
              record.expiresAt && new Date(record.expiresAt) < new Date();
            const recordLevel = levelOf(record);
            return (
              <div
                key={record.id}
                className={`flex flex-col gap-1 px-3 py-2 last:border-0 text-small ${kit.lineBottom}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1 min-w-0">
                    {record.targetType === "user" ? (
                      <PersonIcon className="size-3 text-fg-dim shrink-0" />
                    ) : (
                      <ShieldIcon className="size-3 text-fg-dim shrink-0" />
                    )}
                    <span className="font-strong truncate">
                      {record.username ??
                        roleLabel(t, record.roleDisplayName) ??
                        record.roleName ??
                        record.userId ??
                        record.roleId}
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button
                          className={`px-1 py-0 text-small font-strong text-accent ${kit.selected} ${kit.pickedBox} ${kit.hoverSelected}`}
                        >
                          {t(LEVEL_KEYS[recordLevel].label)}
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="text-small">
                        {PERMISSION_LEVELS.map((level) => (
                          <DropdownMenuItem
                            key={level}
                            onClick={() => handleLevelChange(record, level)}
                          >
                            {recordLevel === level ? (
                              <CheckIcon className="size-3 mr-1" />
                            ) : (
                              <span className="size-3 mr-1" />
                            )}
                            {t(LEVEL_KEYS[level].label)}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6 text-small px-2 text-error"
                      onClick={() => void handleRevoke(record)}
                    >
                      {t("hosts.sharing.revoke")}
                    </Button>
                  </div>
                </div>
                <div className="flex items-center gap-3 text-small text-fg-dim pl-4">
                  <span>
                    {t("hosts.sharing.grantedBy")}:{" "}
                    <span className="text-fg">
                      {record.grantedByUsername ?? "?"}
                    </span>
                  </span>
                  <span className={expired ? "text-error" : ""}>
                    {t("hosts.sharing.expires")}:{" "}
                    {expired ? (
                      <span className="inline-flex items-center gap-1 text-error">
                        <XIcon className="size-3" />
                        {t("hosts.sharing.expired")}
                      </span>
                    ) : record.expiresAt ? (
                      <span className="text-fg">
                        {new Date(record.expiresAt).toLocaleString()}
                      </span>
                    ) : (
                      <span className="text-fg">
                        {t("hosts.sharing.never")}
                      </span>
                    )}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </InlineView>
  );
}
