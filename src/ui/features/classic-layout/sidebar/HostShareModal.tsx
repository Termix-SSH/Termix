import { useState, useEffect, useMemo, useCallback } from "react";
import {
  getFolderAccess,
  revokeFolderAccess,
  type FolderAccessRule,
  getRoles,
  type ShareTarget,
} from "@/api/rbac-api";
import { InlineView, useConfirm } from "@/components/surface/surface-scope";
import { Button } from "@/components/button";
import { Input } from "@/components/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import {
  getHostAccess,
  shareHost,
  shareFolder,
  updateHostAccess,
  revokeHostAccess,
  getUserList,
  getUserInfo,
  type AccessRecord,
} from "@/main-axios";
import { type SharePermissionLevel, type Host } from "@/types/ui-types";
import { Select2 } from "@/components/select2";
import { DocsLink } from "@/components/docs-link";
import { roleLabel } from "@/lib/role-label";
import { useTranslation } from "@/app-api";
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
import { toast } from "sonner";

import { kit } from "@/components/kit-looks";
const PERMISSION_LEVELS: SharePermissionLevel[] = [
  "connect",
  "view",
  "edit",
  "manage",
];

const EXPIRY_PRESETS = [
  { key: "never", hours: null },
  { key: "oneHour", hours: 1 },
  { key: "oneDay", hours: 24 },
  { key: "sevenDays", hours: 24 * 7 },
  { key: "thirtyDays", hours: 24 * 30 },
  { key: "custom", hours: undefined },
] as const;

type ExpiryPresetKey = (typeof EXPIRY_PRESETS)[number]["key"];

function toggleTarget<T>(previous: Set<T>, id: T) {
  const next = new Set(previous);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

export function HostShareModal({
  open,
  onClose,
  host,
  extraHosts,
  folder,
}: {
  open: boolean;
  onClose: () => void;
  host: Host | null;
  extraHosts?: Host[];
  folder?: string | null;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const bulk = !!extraHosts?.length;
  const isFolderShare = !host && !!folder;
  const [search, setSearch] = useState("");
  const [selectedUserIds, setSelectedUserIds] = useState<Set<string>>(
    new Set(),
  );
  const [selectedRoleIds, setSelectedRoleIds] = useState<Set<number>>(
    new Set(),
  );
  const [permissionLevel, setPermissionLevel] =
    useState<SharePermissionLevel>("connect");
  const [expiryPreset, setExpiryPreset] = useState<ExpiryPresetKey>("never");
  const [customHours, setCustomHours] = useState("");
  const [accessList, setAccessList] = useState<AccessRecord[]>([]);
  const [shareUsers, setShareUsers] = useState<
    { id: string; username: string }[]
  >([]);
  const [shareRoles, setShareRoles] = useState<
    { id: number; name: string; displayName?: string }[]
  >([]);
  const [sharingLoaded, setSharingLoaded] = useState(false);
  const [sharingLoadError, setSharingLoadError] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [folderShareSummary, setFolderShareSummary] = useState<{
    hostsShared: number;
    hostsTotal: number;
  } | null>(null);

  useEffect(() => {
    if (!open || (!host && !folder)) return;
    if (sharingLoaded) return;
    setSharingLoaded(true);
    Promise.all([
      host && !bulk
        ? getHostAccess(Number(host.id), host.syncId).catch(() => ({
            accessList: [],
          }))
        : Promise.resolve({ accessList: [] }),
      getUserList().catch(() => ({ users: [] })),
      getRoles().catch(() => ({ roles: [] })),
      getUserInfo().catch(() => null),
    ])
      .then(([accessRes, usersRes, rolesRes, me]) => {
        setAccessList(accessRes.accessList ?? []);
        // Nobody shares with themselves.
        setShareUsers(
          (usersRes.users ?? [])
            .map((u) => ({
              id: String(u.id ?? u.userId),
              username: u.username,
            }))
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
      .catch(() => setSharingLoadError(true));
  }, [open, host, folder, sharingLoaded, bulk]);

  useEffect(() => {
    setSharingLoaded(false);
    setSharingLoadError(false);
    setAccessList([]);
    setSearch("");
    setSelectedUserIds(new Set());
    setSelectedRoleIds(new Set());
    setPermissionLevel("connect");
    setExpiryPreset("never");
    setCustomHours("");
    setFolderShareSummary(null);
  }, [host?.id, folder]);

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

  async function refreshAccessList() {
    if (!host) return;
    const res = await getHostAccess(Number(host.id), host.syncId);
    setAccessList(res.accessList ?? []);
  }

  const [folderRules, setFolderRules] = useState<FolderAccessRule[]>([]);
  const refreshFolderRules = useCallback(async () => {
    if (!isFolderShare || !folder) return;
    try {
      setFolderRules((await getFolderAccess(folder)).rules);
    } catch {
      setFolderRules([]);
    }
  }, [isFolderShare, folder]);
  useEffect(() => {
    if (open) void refreshFolderRules();
  }, [open, refreshFolderRules]);

  async function handleShare() {
    if ((!host && !folder) || selectedCount === 0) return;
    const targets: ShareTarget[] = [
      ...[...selectedUserIds].map(
        (id) => ({ type: "user", id }) as ShareTarget,
      ),
      ...[...selectedRoleIds].map(
        (id) => ({ type: "role", id }) as ShareTarget,
      ),
    ];

    setSubmitting(true);
    try {
      if (isFolderShare && folder) {
        const result = await shareFolder(folder, {
          targets,
          permissionLevel,
          ...(durationHours ? { durationHours } : {}),
        });
        await refreshFolderRules();
        setFolderShareSummary({
          hostsShared: result.hostsShared,
          hostsTotal: result.hostsTotal,
        });
        setSelectedUserIds(new Set());
        setSelectedRoleIds(new Set());
        toast.success(
          t("hosts.folderSharedSuccessfully", {
            count: result.hostsShared,
          }),
        );
      } else if (host) {
        for (const target of [host, ...(extraHosts ?? [])])
          await shareHost(
            Number(target.id),
            {
              targets,
              permissionLevel,
              ...(durationHours ? { durationHours } : {}),
            },
            target.syncId,
          );
        if (bulk) onClose();
        else await refreshAccessList();
        setSelectedUserIds(new Set());
        setSelectedRoleIds(new Set());
        toast.success(t("hosts.hostSharedSuccessfully"));
      }
    } catch {
      toast.error(
        isFolderShare
          ? t("hosts.failedToShareFolder")
          : t("hosts.failedToShareHost"),
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLevelChange(
    record: AccessRecord,
    level: SharePermissionLevel,
  ) {
    if (!host || record.permissionLevel === level) return;
    try {
      await updateHostAccess(
        Number(host.id),
        record.id,
        {
          permissionLevel: level,
        },
        host.syncId,
      );
      setAccessList((prev) =>
        prev.map((entry) =>
          entry.id === record.id ? { ...entry, permissionLevel: level } : entry,
        ),
      );
      toast.success(t("hosts.sharing.accessUpdated"));
    } catch {
      toast.error(t("hosts.sharing.accessUpdateFailed"));
    }
  }

  return (
    <InlineView
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      icon={<ShareAndroidIcon className="size-4" />}
      title={
        isFolderShare
          ? t("hosts.shareFolderTitle", { name: folder ?? "" })
          : bulk
            ? t("hostsPage.shareSelected", { count: 1 + extraHosts!.length })
            : t("hosts.shareHostTitle", { name: host?.name ?? "" })
      }
      bare
    >
      {sharingLoadError && (
        <div
          className={`flex items-start gap-2 px-3 py-2 shrink-0 text-small text-error ${kit.errorBottom}`}
        >
          <ShieldIcon className="size-icon shrink-0 mt-0" />
          <div>{t("hosts.sharing.loadError")}</div>
        </div>
      )}

      {/* Share form: fixed, non-scrolling */}
      <div className={`flex flex-col gap-2 p-3 shrink-0 ${kit.lineBottom}`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1 text-small font-strong text-fg-dim">
            <PeopleIcon className="size-icon" />
            {t("hosts.sharing.shareWithSection")}
          </div>
          <DocsLink core="sharing">{t("hosts.docsLink")}</DocsLink>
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
          className="flex max-h-list flex-col overflow-y-auto"
          role="group"
          aria-label={t("hosts.sharing.shareWithSection")}
        >
          {!filteredUsers.length && !filteredRoles.length && (
            <span className="p-2 text-fg-dim">
              {t("hosts.sharing.noMatches")}
            </span>
          )}
          {[
            ...filteredUsers.map((user) => ({
              id: user.id,
              label: user.username,
              kind: "user" as const,
            })),
            ...filteredRoles.map((role) => ({
              id: role.id,
              label: roleLabel(t, role.displayName || role.name),
              kind: "role" as const,
            })),
          ].map((target) => {
            const selected =
              target.kind === "user"
                ? selectedUserIds.has(target.id)
                : selectedRoleIds.has(target.id);
            return (
              <button
                key={target.kind + target.id}
                aria-pressed={selected}
                className={`flex h-row shrink-0 items-center gap-2 px-2 aria-pressed:text-selected-fg ${kit.hover} ${kit.pressedSelected}`}
                onClick={() => {
                  if (target.kind === "user")
                    setSelectedUserIds((previous) =>
                      toggleTarget(previous, target.id),
                    );
                  else
                    setSelectedRoleIds((previous) =>
                      toggleTarget(previous, target.id),
                    );
                }}
              >
                {target.kind === "user" ? (
                  <PersonIcon
                    aria-label={t("hosts.sharing.usersTab")}
                    className="size-icon"
                  />
                ) : (
                  <ShieldIcon
                    aria-label={t("hosts.sharing.rolesTab")}
                    className="size-icon"
                  />
                )}
                {target.label}
                {selected && <CheckIcon className="size-icon" />}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-1 basis-full min-w-0">
            <span className="text-small font-strong text-fg-dim">
              {t("hosts.sharing.permissionLevelLabel")}
            </span>
            <Select2
              value={permissionLevel}
              onChange={(e) =>
                setPermissionLevel(e.target.value as SharePermissionLevel)
              }
              className={`h-control w-full px-2 text-small ${kit.content} ${kit.lineBox} ${kit.hover}`}
            >
              {PERMISSION_LEVELS.map((level) => (
                <option key={level} value={level}>
                  {t(`hosts.sharing.levels.${level}.label`)}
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
          {t(`hosts.sharing.levels.${permissionLevel}.description`)}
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

      {/* Folder share summary */}
      {isFolderShare && folderShareSummary && (
        <div className="flex items-center gap-1 px-3 py-2 shrink-0 text-small text-fg-dim">
          <ChecklistIcon className="size-icon shrink-0" />
          {t("hosts.sharing.folderShareSummary", {
            shared: folderShareSummary.hostsShared,
            total: folderShareSummary.hostsTotal,
          })}
        </div>
      )}

      {isFolderShare && folderRules.length > 0 && (
        <div className="flex flex-col gap-1 px-3 pb-2 shrink-0">
          <span className="text-small font-strong text-fg-dim">
            {t("hosts.sharing.folderRulesTitle")}
          </span>
          <span className="text-small text-fg-dim">
            {t("hosts.sharing.folderRulesHint")}
          </span>
          {folderRules.map((rule) => (
            <div
              key={rule.id}
              className="flex items-center gap-2 text-small px-1 py-0"
            >
              <span className="flex-1 truncate">
                {rule.targetType === "role"
                  ? roleLabel(t, rule.roleDisplayName) || rule.roleName
                  : rule.username}
              </span>
              <span className="text-small text-fg-dim">
                {t(`hosts.sharing.levels.${rule.permissionLevel}.label`, {
                  defaultValue: rule.permissionLevel,
                })}
              </span>
              <button
                type="button"
                className="text-small text-fg-dim hover:text-error"
                title={t("hosts.sharing.folderRuleRemove")}
                aria-label={t("hosts.sharing.folderRuleRemove")}
                onClick={async () => {
                  let fromHosts = false;
                  const ok = await confirm({
                    title: t("sharing.revokeConfirm", {
                      name:
                        rule.username ??
                        roleLabel(t, rule.roleDisplayName) ??
                        rule.roleName ??
                        "",
                    }),
                    description: (
                      <label className="flex items-center gap-2 text-small">
                        <input
                          type="checkbox"
                          onChange={(event) => {
                            fromHosts = event.target.checked;
                          }}
                        />
                        {t("hosts.sharing.folderRuleRemoveFromHosts")}
                      </label>
                    ),
                    confirmLabel: t("sharing.revoke"),
                  });
                  if (ok)
                    void (
                      revokeFolderAccess as (
                        id: number,
                        options?: { fromHosts?: boolean },
                      ) => Promise<void>
                    )(rule.id, { fromHosts })
                      .then(refreshFolderRules)
                      .catch(() =>
                        toast.error(t("hosts.failedToRevokeAccess")),
                      );
                }}
              >
                <XIcon className="size-icon" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Current access: takes remaining space, scrolls independently */}
      {!isFolderShare && !bulk && (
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
                {t("hosts.sharing.noAccessEntries")}
              </div>
            )}
            {accessList.map((record) => {
              const expired =
                record.expiresAt && new Date(record.expiresAt) < new Date();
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
                            {t(
                              `hosts.sharing.levels.${record.permissionLevel ?? "connect"}.label`,
                            )}
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="text-small">
                          {PERMISSION_LEVELS.map((level) => (
                            <DropdownMenuItem
                              key={level}
                              onClick={() => handleLevelChange(record, level)}
                            >
                              {record.permissionLevel === level ? (
                                <CheckIcon className="size-3 mr-1" />
                              ) : (
                                <span className="size-3 mr-1" />
                              )}
                              {t(`hosts.sharing.levels.${level}.label`)}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-6 text-small px-2 text-error"
                        onClick={async () => {
                          const ok = await confirm({
                            title: t("sharing.revokeConfirm", {
                              name:
                                record.username ??
                                roleLabel(t, record.roleDisplayName) ??
                                record.roleName ??
                                "",
                            }),
                            confirmLabel: t("sharing.revoke"),
                          });
                          if (!ok) return;
                          try {
                            await revokeHostAccess(
                              Number(host!.id),
                              record.id,
                              host!.syncId,
                            );
                            setAccessList((prev) =>
                              prev.filter((entry) => entry.id !== record.id),
                            );
                            toast.success(t("hosts.accessRevoked"));
                          } catch {
                            toast.error(t("hosts.failedToRevokeAccess"));
                          }
                        }}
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
      )}
    </InlineView>
  );
}
