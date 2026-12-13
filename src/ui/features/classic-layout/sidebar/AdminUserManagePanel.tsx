import { Select2 } from "@/components/select2";
import { useConfirm } from "@/components/surface/surface-scope";
import {
  hostProtocolFlags,
  type HostProtocols,
} from "@/sidebar/host-protocols";
import {
  getUserList,
  adminGetUserHosts,
  adminDeleteUserHost,
  adminGetUserCredentials,
  adminDeleteUserCredential,
  adminResetUserPassword,
  adminExportUserData,
  getSessions,
  revokeSession,
  revokeAllUserSessions,
  getApiKeys,
  createApiKey,
  deleteApiKey,
  deleteUser,
  getUserRoles,
  assignRoleToUser,
  removeRoleFromUser,
  type ApiKey,
  type CreatedApiKey,
  type Role,
  type SSHHostWithStatus,
  type UserRole,
} from "@/main-axios";
import { Button } from "@/components/button";
import { Input } from "@/components/input";
import { PasswordInput } from "@/components/password-input";
import { type Host, type Credential } from "@/types/ui-types";
import { mapCredentials, sshHostToHost } from "@/sidebar/HostManagerData";
import { TabStrip } from "@/components/tab-strip";
import { BackButton, PanelShell } from "@/components/panel-layout";
import { useActionSlot } from "@/hooks/use-action-slot";
import { docsUrl } from "@/lib/docs";
import { roleLabel } from "@/lib/role-label";
import { usePermissions } from "@/hooks/use-permissions";
import { useTranslation } from "@/app-api";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Download,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  SquareTerminal,
  Trash2,
  TriangleAlert,
} from "lucide-react";

import { CredentialEditorView } from "./CredentialEditorView";
import { AdminSecondFactorsSection } from "./AdminSecondFactorsSection";
import { HostEditor } from "./HostEditor";
import type { AdminSession, AdminUser } from "./AdminManagementSections";
import { AdminAccessReviewSection } from "./AdminAccessReviewSection";
import { hasUserAdminApi, requireUserAdminApi } from "./user-admin-api";

type ApiErrorLike = {
  response?: {
    data?: {
      error?: string;
      code?: string;
    };
  };
};

// Core tabs, or "plugin:<actionId>" for a tab a plugin contributes to the
// admin.userTabs slot.
type ManageTabId = string;

type EditorState =
  | { kind: "host"; host: Host | null }
  | { kind: "credential"; credential: Credential | null }
  | null;

function apiErrorCode(error: unknown): string | undefined {
  return (error as ApiErrorLike).response?.data?.code;
}

function apiErrorMessage(error: unknown, fallback: string) {
  return (error as ApiErrorLike).response?.data?.error || fallback;
}

export function AdminUserManagePanel({
  user,
  roles,
  onBack,
  onOpenHostTab,
  onUserDeleted,
  onSecondFactorsReset,
  onUserChanged,
}: {
  user: AdminUser;
  roles: Role[];
  onBack: () => void;
  onOpenHostTab?: (host: Host) => void;
  onUserDeleted: () => void;
  onSecondFactorsReset: () => void;
  onUserChanged?: (changes: Partial<AdminUser>) => void;
}) {
  const { t } = useTranslation();
  const { isAdmin } = usePermissions();
  const accountApi = hasUserAdminApi(
    "disableUser",
    "enableUser",
    "adminUpdateUserProfile",
  );
  const [activeTab, setActiveTab] = useState<ManageTabId>("account");
  // Who inherits the hosts and credentials when this account goes:
  // the deleting admin by default, another user, or nobody. Only an admin
  // may take them over.
  const [successor, setSuccessor] = useState<"me" | "none" | string>(
    isAdmin ? "me" : "none",
  );
  const [displayName, setDisplayName] = useState(user.displayName ?? "");
  const [email, setEmail] = useState(user.email ?? "");
  const [profileSaving, setProfileSaving] = useState(false);
  const [statusSaving, setStatusSaving] = useState(false);
  const [successorOptions, setSuccessorOptions] = useState<
    Array<{ id: string; username: string }>
  >([]);
  useEffect(() => {
    getUserList()
      .then((r) =>
        setSuccessorOptions(
          r.users
            .filter((u) => u.userId !== user.id)
            .map((u) => ({ id: u.userId, username: u.username })),
        ),
      )
      .catch(() => {});
  }, [user.id]);
  const [editor, setEditor] = useState<EditorState>(null);
  const [editorProtocols, setEditorProtocols] = useState<HostProtocols>(() =>
    hostProtocolFlags(null),
  );
  const confirm = useConfirm();
  const setConfirmDialog = (
    request: { message: string; onConfirm: () => void } | null,
  ) => {
    if (!request) return;
    void confirm({ title: request.message }).then((ok) => {
      if (ok) void request.onConfirm();
    });
  };

  const [hosts, setHosts] = useState<Host[]>([]);
  const [credentials, setCredentials] = useState<Credential[]>([]);
  const [sessions, setSessions] = useState<AdminSession[]>([]);
  const [apiKeys, setApiKeys] = useState<ApiKey[]>([]);
  const [userRoles, setUserRoles] = useState<UserRole[]>([]);
  const [loading, setLoading] = useState(true);

  // Account tab state
  const [resetPassword, setResetPassword] = useState("");
  const [resetLoading, setResetLoading] = useState(false);
  const [exportLoading, setExportLoading] = useState(false);
  const [newKeyName, setNewKeyName] = useState("");
  const [newKeyScope, setNewKeyScope] = useState("read");
  const [newKeyLoading, setNewKeyLoading] = useState(false);
  const [createdKeyToken, setCreatedKeyToken] = useState<string | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);

  const dataUnlocked = user.dataUnlocked !== false;

  const reloadHosts = () => {
    if (!dataUnlocked) return;
    adminGetUserHosts(user.id)
      .then((raw) =>
        setHosts(raw.map((h) => sshHostToHost(h as SSHHostWithStatus))),
      )
      .catch(() => {});
  };

  const reloadCredentials = () => {
    if (!dataUnlocked) return;
    adminGetUserCredentials(user.id)
      .then((res) => setCredentials(mapCredentials(res)))
      .catch(() => {});
  };

  const reloadSessions = () => {
    getSessions()
      .then(({ sessions: s }) =>
        setSessions(s.filter((session) => session.userId === user.id)),
      )
      .catch(() => {});
  };

  useEffect(() => {
    setLoading(true);
    Promise.allSettled([
      dataUnlocked ? adminGetUserHosts(user.id) : Promise.resolve([]),
      dataUnlocked ? adminGetUserCredentials(user.id) : Promise.resolve([]),
      getSessions(),
      getApiKeys(),
      getUserRoles(user.id),
    ])
      .then(([h, c, sess, keys, ur]) => {
        if (h.status === "fulfilled" && dataUnlocked) {
          setHosts(
            (h.value as SSHHostWithStatus[]).map((raw) => sshHostToHost(raw)),
          );
        }
        if (c.status === "fulfilled" && dataUnlocked) {
          setCredentials(mapCredentials(c.value));
        }
        if (sess.status === "fulfilled") {
          setSessions(
            sess.value.sessions.filter((session) => session.userId === user.id),
          );
        }
        if (keys.status === "fulfilled") {
          setApiKeys(keys.value.apiKeys.filter((k) => k.userId === user.id));
        }
        if (ur.status === "fulfilled") {
          setUserRoles(ur.value.roles);
        }
      })
      .finally(() => setLoading(false));
  }, [user.id, dataUnlocked]);

  const pluginTabs = useActionSlot("admin.userTabs").filter(
    (contribution) =>
      contribution.kind === "component" && contribution.component,
  );
  const activePluginTab = pluginTabs.find(
    (contribution) => `plugin:${contribution.actionId}` === activeTab,
  );
  const manageTabs: { id: ManageTabId; label: string }[] = [
    { id: "account", label: t("admin.manageTabAccount") },
    // Opening someone's data is for admins only.
    ...(isAdmin
      ? [
          { id: "hosts", label: t("admin.manageTabHosts") },
          { id: "credentials", label: t("admin.manageTabCredentials") },
          ...pluginTabs.map((contribution) => ({
            id: `plugin:${contribution.actionId}`,
            label: t(contribution.titleKey),
          })),
        ]
      : []),
    ...(hasUserAdminApi("getAccessReview")
      ? [{ id: "access", label: t("admin.manageTabAccess") }]
      : []),
    { id: "sessions", label: t("admin.manageTabSessions") },
    { id: "danger", label: t("admin.manageTabDanger") },
  ];

  async function handleSaveProfile() {
    setProfileSaving(true);
    try {
      await requireUserAdminApi().adminUpdateUserProfile(user.id, {
        displayName: displayName.trim() || null,
        email: email.trim() || null,
      });
      onUserChanged?.({
        displayName: displayName.trim() || null,
        email: email.trim().toLowerCase() || null,
      });
      toast.success(t("admin.profileSaved"));
    } catch (e) {
      toast.error(apiErrorMessage(e, t("admin.profileSaveFailed")));
    } finally {
      setProfileSaving(false);
    }
  }

  async function handleSetDisabled(disabled: boolean) {
    setStatusSaving(true);
    try {
      const api = requireUserAdminApi();
      if (disabled) await api.disableUser(user.id);
      else await api.enableUser(user.id);
      onUserChanged?.({
        disabled,
        disabledReason: disabled ? "admin" : null,
      });
      if (disabled) setSessions([]);
      toast.success(
        disabled
          ? t("admin.userDisabled", { username: user.username })
          : user.disabledReason === "pending_approval"
            ? t("admin.userApproved", { username: user.username })
            : t("admin.userEnabled", { username: user.username }),
      );
    } catch (e) {
      toast.error(apiErrorMessage(e, t("admin.userStatusFailed")));
    } finally {
      setStatusSaving(false);
    }
  }

  async function handleResetPassword(confirmDataWipe = false) {
    if (resetPassword.length < 6) {
      toast.error(t("admin.createUserPasswordTooShort"));
      return;
    }
    setResetLoading(true);
    try {
      const result = await adminResetUserPassword(
        user.id,
        resetPassword,
        confirmDataWipe,
      );
      setResetPassword("");
      toast.success(
        result.dataWiped
          ? t("admin.resetPasswordSuccessWiped")
          : t("admin.resetPasswordSuccess"),
      );
    } catch (e) {
      if (apiErrorCode(e) === "DATA_WIPE_REQUIRED") {
        setConfirmDialog({
          message: t("admin.resetPasswordConfirmWipe", {
            username: user.username,
          }),
          onConfirm: () => handleResetPassword(true),
        });
      } else {
        toast.error(apiErrorMessage(e, t("admin.resetPasswordFailed")));
      }
    } finally {
      setResetLoading(false);
    }
  }

  async function handleExport() {
    setExportLoading(true);
    try {
      const data = await adminExportUserData(user.id);
      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: "application/json",
      });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `termix-user-${user.username}-export.json`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
      toast.success(t("admin.exportUserDataSuccess"));
    } catch (e) {
      toast.error(apiErrorMessage(e, t("admin.exportUserDataFailed")));
    } finally {
      setExportLoading(false);
    }
  }

  async function handleCreateApiKey() {
    if (!newKeyName.trim()) {
      toast.error(t("admin.apiKeyNameRequired"));
      return;
    }
    setNewKeyLoading(true);
    try {
      const created: CreatedApiKey = await createApiKey(
        newKeyName.trim(),
        user.id,
        undefined,
        [newKeyScope || "read"],
      );
      setApiKeys((prev) => [{ ...created, isActive: true }, ...prev]);
      setCreatedKeyToken(created.token);
      setNewKeyName("");
      setNewKeyScope("read");
      toast.success(t("admin.apiKeyCreatedSuccess", { name: created.name }));
    } catch (e) {
      toast.error(apiErrorMessage(e, t("admin.apiKeyCreateFailed")));
    } finally {
      setNewKeyLoading(false);
    }
  }

  async function handleDeleteUser() {
    setDeleteLoading(true);
    try {
      if (successor === "me") await deleteUser(user.username);
      else await deleteUser(user.username, successor);
      toast.success(t("admin.deleteUserSuccess", { username: user.username }));
      onUserDeleted();
    } catch (e) {
      toast.error(apiErrorMessage(e, t("admin.deleteUserFailed")));
    } finally {
      setDeleteLoading(false);
    }
  }

  const lockedNotice = (
    <div className="flex items-start gap-2.5 p-3 mt-2 border border-border bg-muted/20 text-xs text-muted-foreground">
      <Lock className="size-3.5 shrink-0 mt-0.5" />
      <span>{t("admin.dataLockedNotice", { username: user.username })}</span>
    </div>
  );

  const sectionHeading = (label: string) => (
    <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
      {label}
    </span>
  );

  // Editing one of the user's hosts or credentials takes over the panel.
  if (editor) {
    const close = () => setEditor(null);
    return (
      <div className="flex flex-col flex-1 min-h-0">
        <PanelShell
          leading={<BackButton onClick={close} />}
          title={t("admin.manageEditorBack", { username: user.username })}
          docs={docsUrl("users")}
          status={
            editor.kind === "host"
              ? (editor.host?.name ?? t("manage.newHost"))
              : (editor.credential?.name ?? t("manage.newCredential"))
          }
          scroll={false}
        >
          {editor.kind === "host" ? (
            <HostEditor
              key={editor.host ? editor.host.id : "new-host"}
              host={editor.host}
              onBack={close}
              onSave={() => {
                close();
                reloadHosts();
              }}
              protocols={editorProtocols}
              onProtocolChange={(p) =>
                setEditorProtocols((prev) => ({ ...prev, ...p }))
              }
              hosts={hosts}
              credentials={credentials}
              adminTargetUserId={user.id}
            />
          ) : (
            <CredentialEditorView
              key={editor.credential ? editor.credential.id : "new-cred"}
              credential={editor.credential}
              existingFolders={Array.from(
                new Set(
                  credentials
                    .map((c) => c.folder)
                    .filter((f): f is string => !!f),
                ),
              ).sort()}
              onBack={close}
              onSave={() => {
                close();
                reloadCredentials();
              }}
              adminTargetUserId={user.id}
            />
          )}
        </PanelShell>
      </div>
    );
  }

  return (
    <div className="relative flex flex-col flex-1 min-h-0 overflow-hidden">
      {/* Back bar */}
      <div className="flex flex-col shrink-0 border-b border-border">
        <div className="flex h-12.5 items-center border-b border-border">
          <div className="flex h-full shrink-0 border-r border-border">
            <BackButton onClick={onBack} label={t("admin.backToUsers")} />
          </div>
          <span className="flex min-w-0 flex-1 items-center gap-1.5 px-3 text-xs">
            <span
              className="font-semibold text-foreground truncate max-w-[160px]"
              title={user.username}
            >
              {user.username}
            </span>
            {user.isAdmin && (
              <span className="text-[9px] font-semibold px-1 py-px border border-accent-brand/40 bg-accent-brand/10 text-accent-brand">
                {t("admin.adminBadge")}
              </span>
            )}
            {user.disabled && (
              <span className="text-[9px] font-semibold px-1 py-px border border-destructive/40 text-destructive">
                {user.disabledReason === "pending_approval"
                  ? t("admin.pendingBadge")
                  : t("admin.disabledBadge")}
              </span>
            )}
            {!dataUnlocked && (
              <span className="flex items-center gap-0.5 text-[9px] font-semibold px-1 py-px border border-border text-muted-foreground">
                <Lock className="size-2.5" />
                {t("admin.dataLockedBadge")}
              </span>
            )}
          </span>
        </div>
        <TabStrip
          tabs={manageTabs.map((tab) => ({ ...tab, icon: null }))}
          activeTab={activeTab}
          onTabChange={(id) => setActiveTab(id as ManageTabId)}
        />
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-3 py-3 flex flex-col gap-4">
        {activeTab === "account" && (
          <>
            {accountApi && (
              <div className="flex flex-col gap-2">
                {sectionHeading(t("admin.accountStatusTitle"))}
                <span className="text-xs text-muted-foreground">
                  {user.disabled
                    ? user.disabledReason === "pending_approval"
                      ? t("admin.accountStatusPending")
                      : t("admin.accountStatusDisabled")
                    : t("admin.accountStatusActive")}
                  {user.lastLoginAt &&
                    ` | ${t("admin.lastLogin", {
                      time: new Date(user.lastLoginAt).toLocaleString(),
                    })}`}
                </span>
                <div className="flex items-center gap-2">
                  {user.disabled ? (
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs border-accent-brand/40 text-accent-brand hover:bg-accent-brand/10 hover:text-accent-brand"
                      disabled={statusSaving || (user.isAdmin && !isAdmin)}
                      onClick={() => void handleSetDisabled(false)}
                    >
                      {user.disabledReason === "pending_approval"
                        ? t("admin.approveUser")
                        : t("admin.enableUser")}
                    </Button>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
                      disabled={statusSaving || (user.isAdmin && !isAdmin)}
                      onClick={() =>
                        setConfirmDialog({
                          message: t("admin.disableUserConfirm", {
                            username: user.username,
                          }),
                          onConfirm: () => handleSetDisabled(true),
                        })
                      }
                    >
                      {t("admin.disableUser")}
                    </Button>
                  )}
                </div>
              </div>
            )}

            {accountApi && (
              <div className="flex flex-col gap-2">
                {sectionHeading(t("admin.profileTitle"))}
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Input
                    className="h-8 text-xs flex-1"
                    placeholder={t("admin.displayNamePlaceholder")}
                    aria-label={t("admin.displayName")}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                  />
                  <Input
                    className="h-8 text-xs flex-1"
                    type="email"
                    placeholder={t("admin.emailPlaceholder")}
                    aria-label={t("admin.email")}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 text-xs shrink-0"
                    disabled={profileSaving || (user.isAdmin && !isAdmin)}
                    onClick={() => void handleSaveProfile()}
                  >
                    {t("common.save")}
                  </Button>
                </div>
              </div>
            )}

            {/* Password reset */}
            <div className="flex flex-col gap-2">
              {sectionHeading(t("admin.resetPasswordTitle"))}
              {user.isExternal && !user.passwordHash ? (
                <span className="text-xs text-muted-foreground">
                  {t("admin.resetPasswordExternalOnly")}
                </span>
              ) : (
                <div className="flex items-center gap-2">
                  <PasswordInput
                    className="h-8 text-xs pr-8 flex-1"
                    placeholder={t("admin.resetPasswordPlaceholder")}
                    value={resetPassword}
                    onChange={(e) => setResetPassword(e.target.value)}
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 text-xs border-accent-brand/40 text-accent-brand hover:bg-accent-brand/10 hover:text-accent-brand shrink-0"
                    disabled={resetLoading || !resetPassword}
                    onClick={() => handleResetPassword()}
                  >
                    {resetLoading
                      ? t("admin.resetPasswordWorking")
                      : t("admin.resetPasswordBtn")}
                  </Button>
                </div>
              )}
            </div>

            <AdminSecondFactorsSection
              userId={user.id}
              username={user.username}
              heading={sectionHeading(t("admin.secondFactorsSectionTitle"))}
              requestConfirm={(message, onConfirm) =>
                setConfirmDialog({ message, onConfirm })
              }
              onReset={onSecondFactorsReset}
            />

            {/* Roles */}
            <div className="flex flex-col gap-2">
              {sectionHeading(t("admin.userRoles"))}
              {userRoles.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {userRoles.map((ur) => {
                    const roleInfo = roles.find((r) => r.id === ur.roleId);
                    const isSystem = roleInfo?.isSystem ?? false;
                    return (
                      <span
                        key={ur.roleId}
                        className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 border border-accent-brand/40 bg-accent-brand/10 text-accent-brand"
                      >
                        {roleLabel(t, ur.roleDisplayName)}
                        {!isSystem && (
                          <button
                            type="button"
                            title={t("common.remove")}
                            aria-label={t("common.remove")}
                            onClick={async () => {
                              try {
                                await removeRoleFromUser(user.id, ur.roleId);
                                setUserRoles((prev) =>
                                  prev.filter((r) => r.roleId !== ur.roleId),
                                );
                              } catch {
                                toast.error(t("admin.removeRoleFailed"));
                              }
                            }}
                            className="hover:text-destructive ml-0.5"
                          >
                            ×
                          </button>
                        )}
                      </span>
                    );
                  })}
                </div>
              )}
              <div className="flex flex-wrap gap-1.5">
                {roles
                  .filter(
                    (r) =>
                      !r.isSystem &&
                      !userRoles.some((ur) => ur.roleId === r.id),
                  )
                  .map((r) => (
                    <button
                      key={r.id}
                      onClick={async () => {
                        try {
                          await assignRoleToUser(user.id, r.id);
                          setUserRoles((prev) => [
                            ...prev,
                            {
                              userId: user.id,
                              roleId: r.id,
                              roleName: r.name,
                              roleDisplayName: r.displayName,
                              grantedBy: "",
                              grantedByUsername: "",
                              grantedAt: new Date().toISOString(),
                            },
                          ]);
                        } catch {
                          toast.error(t("admin.assignRoleFailed"));
                        }
                      }}
                      className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 border border-border text-muted-foreground hover:border-accent-brand/40 hover:text-accent-brand transition-colors"
                    >
                      + {r.displayName}
                    </button>
                  ))}
              </div>
            </div>

            {/* API keys */}
            <div className="flex flex-col gap-2">
              {sectionHeading(t("admin.manageApiKeys"))}
              <div className="flex items-center gap-2">
                <Input
                  className="h-8 text-xs flex-1"
                  placeholder={t("admin.apiKeyNamePlaceholder")}
                  value={newKeyName}
                  onChange={(e) => setNewKeyName(e.target.value)}
                />
                <Select2
                  aria-label={t("admin.apiKeyScope")}
                  className="h-8 text-xs shrink-0"
                  value={newKeyScope}
                  onChange={(e) => setNewKeyScope(e.target.value)}
                >
                  <option value="read">{t("admin.apiKeyScopeReadAll")}</option>
                  <option value="operations:read">
                    {t("admin.apiKeyScopeRead")}
                  </option>
                  <option value="operations:run">
                    {t("admin.apiKeyScopeRun")}
                  </option>
                  <option value="full">{t("admin.apiKeyScopeFull")}</option>
                </Select2>
                <Button
                  variant="outline"
                  className="h-8 text-xs border-accent-brand/40 text-accent-brand hover:bg-accent-brand/10 hover:text-accent-brand shrink-0"
                  disabled={newKeyLoading || !newKeyName.trim()}
                  onClick={handleCreateApiKey}
                >
                  <Plus className="size-3" />
                  {t("admin.createKey")}
                </Button>
              </div>
              {newKeyScope.startsWith("operations:") && (
                <p className="text-[10px] text-muted-foreground">
                  {t("admin.apiKeyScopeHint")}
                </p>
              )}
              {createdKeyToken && (
                <div className="flex flex-col gap-1 p-2 border border-accent-brand/30 bg-accent-brand/5">
                  <span className="text-[10px] text-muted-foreground">
                    {t("admin.apiKeyCopyNotice")}
                  </span>
                  <code className="text-[10px] font-mono break-all text-accent-brand">
                    {createdKeyToken}
                  </code>
                </div>
              )}
              {apiKeys.length === 0 ? (
                <span className="text-xs text-muted-foreground">
                  {t("admin.noApiKeysForUser")}
                </span>
              ) : (
                apiKeys.map((key) => (
                  <div
                    key={key.id}
                    className="flex items-center justify-between py-1.5 border-b border-border last:border-0"
                  >
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <span className="text-xs font-semibold truncate">
                        {key.name}
                      </span>
                      <span className="text-[10px] font-mono text-muted-foreground">
                        {key.tokenPrefix}…
                      </span>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-6 text-muted-foreground hover:text-destructive shrink-0"
                      title={t("admin.revokeKey")}
                      aria-label={t("admin.revokeKey")}
                      onClick={async () => {
                        try {
                          await deleteApiKey(key.id);
                          setApiKeys((prev) =>
                            prev.filter((k) => k.id !== key.id),
                          );
                        } catch {
                          toast.error(t("admin.apiKeyDeleteFailed"));
                        }
                      }}
                    >
                      <Trash2 className="size-3" />
                    </Button>
                  </div>
                ))
              )}
            </div>

            {/* Data export */}
            <div className="flex flex-col gap-2">
              {sectionHeading(t("admin.exportUserData"))}
              <div className="flex items-center justify-between">
                <span className="text-xs text-muted-foreground">
                  {t("admin.exportUserDataDesc")}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 text-[10px] shrink-0 ml-3"
                  disabled={exportLoading || !dataUnlocked}
                  onClick={handleExport}
                >
                  <Download className="size-3" />
                  {exportLoading ? t("admin.exporting") : t("admin.export")}
                </Button>
              </div>
              {!dataUnlocked && lockedNotice}
            </div>
          </>
        )}

        {activeTab === "hosts" &&
          (!dataUnlocked ? (
            lockedNotice
          ) : (
            <div className="flex flex-col">
              <div className="flex items-center justify-between py-2 border-b border-border">
                <span className="text-[10px] text-muted-foreground">
                  {t("admin.hostsCount", { count: hosts.length })}
                </span>
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-6 text-muted-foreground hover:text-foreground"
                    onClick={reloadHosts}
                    title={t("common.refresh")}
                    aria-label={t("common.refresh")}
                  >
                    <RefreshCw className="size-3" />
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-6 text-[10px] border-accent-brand/40 text-accent-brand hover:bg-accent-brand/10 hover:text-accent-brand"
                    onClick={() => {
                      setEditorProtocols(hostProtocolFlags(null));
                      setEditor({ kind: "host", host: null });
                    }}
                  >
                    <Plus className="size-3" />
                    {t("admin.addHostForUser")}
                  </Button>
                </div>
              </div>
              {!loading && hosts.length === 0 && (
                <span className="text-xs text-muted-foreground py-3">
                  {t("admin.noHostsForUser")}
                </span>
              )}
              {hosts.map((host) => (
                <div
                  key={host.id}
                  className="flex items-center justify-between py-2.5 border-b border-border last:border-0"
                >
                  <div className="flex flex-col gap-0.5 min-w-0">
                    <span className="text-xs font-semibold truncate max-w-[180px]">
                      {host.name || host.ip}
                    </span>
                    <span className="text-[10px] font-mono text-muted-foreground truncate">
                      {host.username ? `${host.username}@` : ""}
                      {host.ip}:{host.port}
                    </span>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    {onOpenHostTab && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-6 text-muted-foreground hover:text-accent-brand"
                        title={t("admin.connectToHost")}
                        onClick={() => onOpenHostTab(host)}
                      >
                        <SquareTerminal className="size-3" />
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-6 text-muted-foreground hover:text-foreground"
                      title={t("common.edit")}
                      aria-label={t("common.edit")}
                      onClick={() => {
                        setEditorProtocols(hostProtocolFlags(host));
                        setEditor({ kind: "host", host });
                      }}
                    >
                      <Pencil className="size-3" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-6 text-muted-foreground hover:text-destructive"
                      title={t("common.delete")}
                      aria-label={t("common.delete")}
                      onClick={() =>
                        setConfirmDialog({
                          message: t("admin.deleteHostConfirm", {
                            name: host.name || host.ip,
                            username: user.username,
                          }),
                          onConfirm: async () => {
                            try {
                              await adminDeleteUserHost(
                                user.id,
                                Number(host.id),
                              );
                              setHosts((prev) =>
                                prev.filter((h) => h.id !== host.id),
                              );
                              toast.success(t("admin.hostDeletedSuccess"));
                            } catch (e) {
                              toast.error(
                                apiErrorMessage(e, t("admin.hostDeleteFailed")),
                              );
                            }
                          },
                        })
                      }
                    >
                      <Trash2 className="size-3" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          ))}

        {activeTab === "credentials" &&
          (!dataUnlocked ? (
            lockedNotice
          ) : (
            <div className="flex flex-col">
              <div className="flex items-center justify-between py-2 border-b border-border">
                <span className="text-[10px] text-muted-foreground">
                  {t("admin.credentialsCount", { count: credentials.length })}
                </span>
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-6 text-muted-foreground hover:text-foreground"
                    onClick={reloadCredentials}
                    title={t("common.refresh")}
                    aria-label={t("common.refresh")}
                  >
                    <RefreshCw className="size-3" />
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-6 text-[10px] border-accent-brand/40 text-accent-brand hover:bg-accent-brand/10 hover:text-accent-brand"
                    onClick={() => {
                      setEditor({ kind: "credential", credential: null });
                    }}
                  >
                    <Plus className="size-3" />
                    {t("admin.addCredentialForUser")}
                  </Button>
                </div>
              </div>
              {!loading && credentials.length === 0 && (
                <span className="text-xs text-muted-foreground py-3">
                  {t("admin.noCredentialsForUser")}
                </span>
              )}
              {credentials.map((cred) => (
                <div
                  key={cred.id}
                  className="flex items-center justify-between py-2.5 border-b border-border last:border-0"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <KeyRound className="size-3.5 text-muted-foreground shrink-0" />
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <span className="text-xs font-semibold truncate max-w-[180px]">
                        {cred.name}
                      </span>
                      <span className="flex gap-2.5 text-[10px] text-muted-foreground min-w-0">
                        <span className="truncate">{cred.username || "-"}</span>
                        <span className="shrink-0">{cred.type}</span>
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-6 text-muted-foreground hover:text-foreground"
                      title={t("common.edit")}
                      aria-label={t("common.edit")}
                      onClick={() => {
                        setEditor({ kind: "credential", credential: cred });
                      }}
                    >
                      <Pencil className="size-3" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-6 text-muted-foreground hover:text-destructive"
                      title={t("common.delete")}
                      aria-label={t("common.delete")}
                      onClick={() =>
                        setConfirmDialog({
                          message: t("admin.deleteCredentialConfirm", {
                            name: cred.name,
                            username: user.username,
                          }),
                          onConfirm: async () => {
                            try {
                              await adminDeleteUserCredential(
                                user.id,
                                Number(cred.id),
                              );
                              setCredentials((prev) =>
                                prev.filter((c) => c.id !== cred.id),
                              );
                              toast.success(
                                t("admin.credentialDeletedSuccess"),
                              );
                            } catch (e) {
                              toast.error(
                                apiErrorMessage(
                                  e,
                                  t("admin.credentialDeleteFailed"),
                                ),
                              );
                            }
                          },
                        })
                      }
                    >
                      <Trash2 className="size-3" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          ))}

        {activePluginTab &&
          (!dataUnlocked ? (
            lockedNotice
          ) : (
            <activePluginTab.component user={user} />
          ))}

        {activeTab === "sessions" && (
          <div className="flex flex-col">
            <div className="flex items-center justify-between py-2 border-b border-border">
              <span className="text-[10px] text-muted-foreground">
                {t("admin.sessionsActive", { count: sessions.length })}
              </span>
              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-6 text-muted-foreground hover:text-foreground"
                  onClick={reloadSessions}
                  title={t("common.refresh")}
                  aria-label={t("common.refresh")}
                >
                  <RefreshCw className="size-3" />
                </Button>
                {sessions.length > 0 && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-6 text-[10px] border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
                    onClick={async () => {
                      try {
                        await revokeAllUserSessions(user.id);
                        setSessions([]);
                        toast.success(t("admin.allSessionsRevoked"));
                      } catch {
                        toast.error(t("admin.revokeSessionsFailed"));
                      }
                    }}
                  >
                    {t("admin.revokeAll")}
                  </Button>
                )}
              </div>
            </div>
            {!loading && sessions.length === 0 && (
              <span className="text-xs text-muted-foreground py-3">
                {t("admin.noSessionsForUser")}
              </span>
            )}
            {sessions.map((session) => (
              <div
                key={session.id}
                className="flex items-start justify-between py-2.5 border-b border-border last:border-0 gap-2"
              >
                <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                  <span className="text-[10px] text-muted-foreground truncate">
                    {session.deviceInfo}
                  </span>
                  <span className="text-[10px] text-muted-foreground">
                    {t("admin.sessionActive", { time: session.lastActiveAt })}
                  </span>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-6 text-muted-foreground hover:text-destructive shrink-0"
                  title={t("admin.revokeSession")}
                  aria-label={t("admin.revokeSession")}
                  onClick={async () => {
                    try {
                      await revokeSession(session.id);
                      setSessions((prev) =>
                        prev.filter((s) => s.id !== session.id),
                      );
                    } catch {
                      toast.error(t("admin.revokeSessionFailed"));
                    }
                  }}
                >
                  <Trash2 className="size-3" />
                </Button>
              </div>
            ))}
          </div>
        )}

        {activeTab === "access" && (
          <AdminAccessReviewSection
            open
            onToggle={() => {}}
            roles={roles}
            initialUserId={user.id}
          />
        )}

        {activeTab === "danger" && (
          <div className="flex flex-col gap-3">
            <div className="flex items-start gap-2.5 border border-destructive/30 bg-destructive/5 px-3 py-2.5">
              <TriangleAlert className="size-4 text-destructive shrink-0 mt-0.5" />
              <div className="flex flex-col gap-2 flex-1">
                <span className="text-xs text-muted-foreground">
                  {t("admin.deleteUserDangerDesc", {
                    username: user.username,
                  })}
                </span>
                <label className="flex flex-col gap-1 text-[10px] text-muted-foreground">
                  {t("admin.deleteSuccessorLabel")}
                  <Select2
                    value={successor}
                    onChange={(e) => setSuccessor(e.target.value)}
                    className="h-7 border border-border bg-(--field) px-2 text-xs text-foreground outline-none"
                  >
                    {isAdmin && (
                      <option value="me">{t("admin.deleteSuccessorMe")}</option>
                    )}
                    {successorOptions.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.username}
                      </option>
                    ))}
                    <option value="none">
                      {t("admin.deleteSuccessorNone")}
                    </option>
                  </Select2>
                  <span>{t("admin.deleteSuccessorDesc")}</span>
                </label>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 text-[10px] border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive self-start"
                  disabled={deleteLoading || user.isAdmin}
                  onClick={() =>
                    setConfirmDialog({
                      message: t("admin.deleteUserConfirm", {
                        username: user.username,
                      }),
                      onConfirm: handleDeleteUser,
                    })
                  }
                >
                  <Trash2 className="size-3" />
                  {t("admin.deleteUser", { username: user.username })}
                </Button>
                {user.isAdmin && (
                  <span className="text-[10px] text-muted-foreground">
                    {t("admin.deleteUserAdminBlocked")}
                  </span>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
