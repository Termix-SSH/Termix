import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "@/app-api";
import { toast } from "sonner";
import { PeopleIcon, PersonIcon, ShieldCheckIcon } from "@/components/icons";
import { Button } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
import { ErrorLine, FormRow, SectionHeading } from "@/components/form-row";
import { ListRow } from "@/components/list-row";
import { ToolbarSelect } from "@/components/panel-layout";
import { SearchBox } from "@/components/search-box";
import { InlineView, useConfirm } from "@/components/surface/surface-scope";
import { Table, type TableColumn } from "@/components/table";
import { ViewTabs } from "@/components/view-tabs";
import type {
  ShareableRole,
  ShareableUser,
  SnippetShareInput,
  SnippetsApi,
} from "./snippets-api";
import { errorMessage, type Snippet, type SnippetAccessEntry } from "./types";
import { docsUrl } from "@/lib/docs";

export type ShareTarget =
  { kind: "snippet"; snippet: Snippet } | { kind: "folder"; name: string };

const EXPIRY_HOURS = [0, 1, 24, 168, 720] as const;

const DOCS_URL = docsUrl("snippetsGuideShare");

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
      toast.error(errorMessage(err, t("shareFailed")));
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
      toast.error(errorMessage(err, t("revokeFailed")));
    }
  }

  const columns: TableColumn<SnippetAccessEntry>[] = [
    {
      id: "who",
      header: t("shareWith"),
      cell: (entry) => (
        <span className="flex min-w-0 items-center gap-1">
          {entry.targetType === "user" ? <PersonIcon /> : <ShieldCheckIcon />}
          <span className="truncate">{accessName(entry)}</span>
        </span>
      ),
      sortValue: accessName,
      width: 200,
    },
    {
      id: "by",
      header: t("grantedBy"),
      cell: (entry) => entry.grantedByUsername ?? "",
      dim: true,
      width: 140,
    },
    {
      id: "expires",
      header: t("shareExpiry"),
      cell: (entry) => {
        if (entry.expiresAt && new Date(entry.expiresAt) < new Date()) {
          return <span className="text-error">{t("expired")}</span>;
        }
        return entry.expiresAt
          ? new Date(entry.expiresAt).toLocaleString()
          : t("shareExpiryOptions.h0");
      },
      dim: true,
    },
  ];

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

  return (
    <InlineView
      open
      onOpenChange={(open) => !open && onBack()}
      title={
        target.kind === "snippet"
          ? t("shareSnippetTitle", { name: target.snippet.name })
          : t("shareFolderTitle", { name: target.name })
      }
      actions={
        <Button variant="link" asChild>
          <a href={DOCS_URL} target="_blank" rel="noreferrer">
            {t("docsLink")}
          </a>
        </Button>
      }
    >
      <div className="flex flex-col gap-3 p-4">
        {loadError && <ErrorLine>{t("shareLoadFailed")}</ErrorLine>}
        <FormRow
          label={t("shareWith")}
          hint={target.kind === "folder" ? t("shareFolderHint") : undefined}
        >
          <ViewTabs
            label={t("shareWith")}
            value={tab}
            onChange={setTab}
            tabs={[
              {
                id: "user",
                label: t("usersTab"),
                count: selectedUsers.size || undefined,
              },
              {
                id: "role",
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
          <div
            role="listbox"
            aria-multiselectable
            aria-label={t(tab === "user" ? "usersTab" : "rolesTab")}
            className="flex max-h-list flex-col overflow-y-auto"
          >
            {people.length === 0 ? (
              <span className="p-2 text-small text-fg-dim">
                {t("shareNoMatches")}
              </span>
            ) : (
              people.map((entry) => (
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
              ))
            )}
          </div>
        </FormRow>
        <FormRow label={t("shareExpiry")}>
          <ToolbarSelect
            label={t("shareExpiry")}
            value={String(expiryHours)}
            onChange={(next) => setExpiryHours(Number(next))}
            options={EXPIRY_HOURS.map((hours) => ({
              value: String(hours),
              label: t(`shareExpiryOptions.h${hours}`),
            }))}
          />
        </FormRow>
        <div className="flex justify-end">
          <Button
            variant="primary"
            disabled={selectedCount === 0 || submitting}
            onClick={() => void handleShare()}
          >
            <PeopleIcon />
            {selectedCount > 0
              ? t("shareWithCount", { count: selectedCount })
              : t("shareButton")}
          </Button>
        </div>
        {target.kind === "folder" && folderSummary !== null && (
          <p className="text-small text-fg-dim">
            {t("shareFolderSummary", { count: folderSummary })}
          </p>
        )}
      </div>
      {target.kind === "snippet" && (
        <>
          <SectionHeading className="px-4" title={t("currentAccess")} />
          <Table
            label={t("currentAccess")}
            columns={columns}
            rows={access}
            rowKey={(entry) => String(entry.id)}
            rowActions={(entry) => [
              {
                id: "revoke",
                label: t("revokeAccess"),
                danger: true,
                onSelect: () => void handleRevoke(entry),
              },
            ]}
            state={
              <span className="text-small text-fg-dim">
                {t("notSharedYet")}
              </span>
            }
          />
        </>
      )}
    </InlineView>
  );
}
