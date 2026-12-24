import { formatDateTime } from "@/lib/format";
import { kit } from "@/components/kit-looks";
import { DocsLink } from "@/components/docs-link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "@/app-api";
import { toast } from "sonner";
import {
  PeopleIcon,
  PersonIcon,
  ShieldCheckIcon,
  TrashIcon,
} from "@/components/icons";
import { Button, ButtonGroup } from "@/components/button";
import { Card } from "@/components/card";
import { Checkbox } from "@/components/checkbox";
import { EmptyState } from "@/components/empty-state";
import { FormPage } from "@/components/form-page";
import { ErrorLine, FormRow } from "@/components/form-row";
import { List, ListRow } from "@/components/list";
import { SearchBox } from "@/components/search-box";
import { SectionCard, SectionColumns } from "@/components/section-card";
import { Select } from "@/components/select";
import { useConfirm } from "@/components/surface/surface-scope";
import type {
  ShareableRole,
  ShareableUser,
  SnippetShareInput,
  SnippetsApi,
} from "./snippets-api";
import { type Snippet, type SnippetAccessEntry } from "./types";
import { apiErrorMessage } from "@/lib/error-message";

export type ShareTarget =
  { kind: "snippet"; snippet: Snippet } | { kind: "folder"; name: string };

const EXPIRY_HOURS = [0, 1, 24, 168, 720] as const;

function accessName(entry: SnippetAccessEntry): string {
  return String(
    entry.username ??
      entry.roleDisplayName ??
      entry.roleName ??
      entry.userId ??
      entry.roleId ??
      "",
  );
}

/** Share a snippet or a folder with users and roles, and see who has it. */
export function SnippetShareView({
  target,
  client,
  onBack,
}: {
  target: ShareTarget;
  client: SnippetsApi;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [users, setUsers] = useState<ShareableUser[]>([]);
  const [roles, setRoles] = useState<ShareableRole[]>([]);
  const [access, setAccess] = useState<SnippetAccessEntry[]>([]);
  const [tab, setTab] = useState<"user" | "role">("user");
  const [search, setSearch] = useState("");
  const [selectedUsers, setSelectedUsers] = useState<Set<string>>(new Set());
  const [selectedRoles, setSelectedRoles] = useState<Set<number>>(new Set());
  const [expiryHours, setExpiryHours] = useState<number>(0);
  const [loadError, setLoadError] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [folderSummary, setFolderSummary] = useState<number | null>(null);

  const snippetId = target.kind === "snippet" ? target.snippet.id : null;
  const selectedCount = selectedUsers.size + selectedRoles.size;

  const loadAccess = useCallback(async () => {
    if (snippetId === null) return;
    const list = await client.getAccess(snippetId);
    setAccess(Array.isArray(list) ? list : []);
  }, [client, snippetId]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      client.shareTargetUsers(),
      client.shareTargetRoles(),
      loadAccess(),
    ])
      .then(([usersRes, rolesRes]) => {
        if (cancelled) return;
        setUsers(usersRes.users ?? []);
        setRoles(rolesRes.roles ?? []);
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [client, loadAccess]);

  const query = search.trim().toLowerCase();
  const filteredUsers = useMemo(
    () => users.filter((u) => u.username.toLowerCase().includes(query)),
    [users, query],
  );
  const filteredRoles = useMemo(
    () =>
      roles.filter((r) =>
        (r.displayName || r.name).toLowerCase().includes(query),
      ),
    [roles, query],
  );

  function toggle<T>(set: Set<T>, value: T): Set<T> {
    const next = new Set(set);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    return next;
  }

  async function handleShare() {
    if (selectedCount === 0) return;
    const expiresAt =
      expiryHours > 0
        ? new Date(Date.now() + expiryHours * 3600_000).toISOString()
        : null;
    const bodies: SnippetShareInput[] = [
      ...[...selectedUsers].map((id) => ({
        targetType: "user" as const,
        targetUserId: id,
        expiresAt,
      })),
      ...[...selectedRoles].map((id) => ({
        targetType: "role" as const,
        targetRoleId: id,
        expiresAt,
      })),
    ];

    setSubmitting(true);
    try {
      if (target.kind === "snippet") {
        for (const body of bodies) await client.share(target.snippet.id, body);
        await loadAccess();
      } else {
        let shared = 0;
        for (const body of bodies) {
          const result = await client.shareFolder(target.name, body);
          shared = Math.max(shared, result.snippetsShared ?? 0);
        }
        setFolderSummary(shared);
      }
      toast.success(t("shareSuccess", { count: selectedCount }));
      setSelectedUsers(new Set());
      setSelectedRoles(new Set());
    } catch (err) {
      toast.error(apiErrorMessage(err, t("shareFailed")));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRevoke(entry: SnippetAccessEntry) {
    if (snippetId === null) return;
    const ok = await confirm({
      title: t("revokeConfirm", {
        name: entry.username ?? entry.roleDisplayName ?? entry.roleName ?? "",
      }),
      confirmLabel: t("revokeAccess"),
    });
    if (!ok) return;
    try {
      await client.revokeAccess(snippetId, entry.id);
      setAccess((prev) => prev.filter((a) => a.id !== entry.id));
      toast.success(t("revokeSuccess"));
    } catch (err) {
      toast.error(apiErrorMessage(err, t("revokeFailed")));
    }
  }

  const people =
    tab === "user"
      ? filteredUsers.map((user) => ({
          key: user.id,
          name: user.username,
          checked: selectedUsers.has(user.id),
          toggle: () => setSelectedUsers((prev) => toggle(prev, user.id)),
        }))
      : filteredRoles.map((role) => ({
          key: String(role.id),
          name: role.displayName || role.name,
          checked: selectedRoles.has(role.id),
          toggle: () => setSelectedRoles((prev) => toggle(prev, role.id)),
        }));

  const sortedAccess = [...access].sort((a, b) =>
    accessName(a).localeCompare(accessName(b)),
  );
  const expiryText = (entry: SnippetAccessEntry) => {
    if (entry.expiresAt && new Date(entry.expiresAt) < new Date()) {
      return <span className="text-error">{t("expired")}</span>;
    }
    return entry.expiresAt
      ? formatDateTime(entry.expiresAt)
      : t("shareExpiryOptions.h0");
  };

  return (
    <FormPage
      title={
        target.kind === "snippet"
          ? t("shareSnippetTitle", { name: target.snippet.name })
          : t("shareFolderTitle", { name: target.name })
      }
      subPage
      onCancel={onBack}
      actions={
        <Button
          variant="primary"
          busy={submitting}
          disabled={selectedCount === 0 || submitting}
          onClick={() => void handleShare()}
        >
          <PeopleIcon />
          {selectedCount > 0
            ? t("shareWithCount", { count: selectedCount })
            : t("shareButton")}
        </Button>
      }
      status={
        loadError ? (
          <ErrorLine>{t("shareLoadFailed")}</ErrorLine>
        ) : target.kind === "folder" && folderSummary !== null ? (
          <span className="text-small text-fg-dim">
            {t("shareFolderSummary", { count: folderSummary })}
          </span>
        ) : undefined
      }
      end={
        <>
          <DocsLink core="snippetsGuideShare" />
          <Button variant="ghost" onClick={onBack}>
            {t("close")}
          </Button>
        </>
      }
    >
      <SectionColumns
        side={
          target.kind === "snippet" ? (
            <Card title={t("currentAccess")} flush>
              <List
                label={t("currentAccess")}
                empty={
                  <EmptyState icon={PeopleIcon} title={t("notSharedYet")} />
                }
              >
                {sortedAccess.map((entry) => (
                  <ListRow
                    key={entry.id}
                    icon={
                      entry.targetType === "user" ? (
                        <PersonIcon />
                      ) : (
                        <ShieldCheckIcon />
                      )
                    }
                    title={accessName(entry)}
                    detail={
                      <>
                        {entry.grantedByUsername
                          ? `${t("grantedBy")} ${entry.grantedByUsername} | `
                          : ""}
                        {expiryText(entry)}
                      </>
                    }
                    menu={[
                      {
                        id: "revoke",
                        label: t("revokeAccess"),
                        icon: <TrashIcon />,
                        danger: true,
                        onSelect: () => void handleRevoke(entry),
                      },
                    ]}
                  />
                ))}
              </List>
            </Card>
          ) : undefined
        }
      >
        <SectionCard title={t("shareWith")}>
          {target.kind === "folder" && (
            <p className="text-small text-fg-dim">{t("shareFolderHint")}</p>
          )}
          <FormRow label={t("shareTo")}>
            <div className="flex min-w-0 flex-col gap-2">
              <ButtonGroup<"user" | "role">
                label={t("shareWith")}
                value={tab}
                onChange={setTab}
                items={[
                  {
                    value: "user",
                    label: t("usersTab"),
                    count: selectedUsers.size || undefined,
                  },
                  {
                    value: "role",
                    label: t("rolesTab"),
                    count: selectedRoles.size || undefined,
                  },
                ]}
              />
              <SearchBox
                value={search}
                onChange={setSearch}
                placeholder={t("shareSearchPlaceholder")}
              />
              <List
                label={t(tab === "user" ? "usersTab" : "rolesTab")}
                className={`max-h-list overflow-y-auto ${kit.field}`}
                empty={
                  <div className="flex h-row items-center px-2 text-small text-fg-dim">
                    {t("shareNoMatches")}
                  </div>
                }
              >
                {people.map((entry) => (
                  <ListRow
                    key={entry.key}
                    selected={entry.checked}
                    onSelect={entry.toggle}
                    icon={
                      <Checkbox
                        checked={entry.checked}
                        tabIndex={-1}
                        aria-hidden
                      />
                    }
                    title={entry.name}
                  />
                ))}
              </List>
            </div>
          </FormRow>
          <FormRow label={t("shareExpiry")}>
            <Select
              aria-label={t("shareExpiry")}
              value={String(expiryHours)}
              onValueChange={(next) => setExpiryHours(Number(next))}
              options={EXPIRY_HOURS.map((hours) => ({
                value: String(hours),
                label: t(`shareExpiryOptions.h${hours}`),
              }))}
            />
          </FormRow>
        </SectionCard>
      </SectionColumns>
    </FormPage>
  );
}
