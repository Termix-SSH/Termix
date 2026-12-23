import { useState } from "react";
import { toast } from "sonner";
import { usePermission, usePluginApi, useTranslation } from "@/app-api";
import { AddButton } from "@/components/button";
import { DocsLink } from "@/components/docs-link";
import { EmptyState } from "@/components/empty-state";
import { KeyIcon, PencilIcon, PeopleIcon, TrashIcon } from "@/components/icons";
import { LoadingState } from "@/components/loading-state";
import type { RowAction } from "@/components/row-actions";
import { SubPage } from "@/components/sub-page";
import { useConfirm } from "@/components/surface/surface-scope";
import { Table, type TableColumn } from "@/components/table";
import { useIsMobile } from "@/hooks/use-mobile";
import { ProfileForm } from "./ProfileForm";
import { PROFILES_CHANGED_EVENT, type CertificateProfile } from "./types";
import { apiErrorMessage } from "@/lib/error-message";
import { useProfiles } from "./use-profiles";

const DOCS_URL = "https://docs.termix.site/plugins/vault";

/** Certificate profiles, opened over the Credentials list. */
export function ProfilesPage({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation();
  const api = usePluginApi();
  const confirm = useConfirm();
  const mobile = useIsMobile();
  const canShare = usePermission("share");
  const { profiles, loading, failed } = useProfiles();
  const [editing, setEditing] = useState<{
    profile: CertificateProfile | null;
  } | null>(null);

  const changed = () => window.dispatchEvent(new Event(PROFILES_CHANGED_EVENT));

  const setShared = async (profile: CertificateProfile, shared: boolean) => {
    try {
      await api.put(`/profiles/${profile.id}`, { shared });
      toast.success(t("profiles.saved"));
      changed();
    } catch (error) {
      toast.error(apiErrorMessage(error, t("profiles.saveFailed")));
    }
  };

  const remove = async (profile: CertificateProfile) => {
    const ok = await confirm({
      title: t("profiles.deleteConfirm", { name: profile.name }),
      confirmLabel: t("common.delete"),
    });
    if (!ok) return;
    try {
      await api.delete(`/profiles/${profile.id}`);
      toast.success(t("profiles.deleted"));
      changed();
    } catch (error) {
      toast.error(apiErrorMessage(error, t("profiles.deleteFailed")));
    }
  };

  // Only the owner may change a profile.
  const actionsFor = (profile: CertificateProfile): RowAction[] => {
    if (!profile.owned) return [];
    return [
      {
        id: "edit",
        label: t("profiles.edit"),
        icon: <PencilIcon />,
        onSelect: () => setEditing({ profile }),
      },
      ...(canShare
        ? [
            {
              id: "share",
              label: t(
                profile.shared
                  ? "profiles.stopSharing"
                  : "profiles.shareWithAll",
              ),
              icon: <PeopleIcon />,
              onSelect: () => void setShared(profile, !profile.shared),
            },
          ]
        : []),
      {
        id: "delete",
        label: t("profiles.delete"),
        icon: <TrashIcon />,
        danger: true,
        separator: true,
        onSelect: () => void remove(profile),
      },
    ];
  };

  const columns: TableColumn<CertificateProfile>[] = [
    {
      id: "name",
      header: t("profiles.name"),
      width: 240,
      sortValue: (profile) => profile.name.toLocaleLowerCase(),
      cell: (profile) => (
        <div className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 truncate">{profile.name}</span>
          {profile.shared && (
            <span className="shrink-0 text-small text-fg-dim">
              {t("profiles.sharedBadge")}
            </span>
          )}
        </div>
      ),
    },
    {
      id: "kind",
      header: t("profiles.provider"),
      width: 160,
      sortValue: (profile) => profile.provider,
      cell: (profile) => t(`profiles.providers.${profile.provider}`),
    },
    {
      id: "address",
      header: t("profiles.vaultAddr"),
      sortValue: (profile) => profile.vaultAddr,
      cell: (profile) => profile.vaultAddr,
      mono: true,
    },
  ];

  if (editing) {
    return (
      <ProfileForm profile={editing.profile} onDone={() => setEditing(null)} />
    );
  }

  return (
    <SubPage
      onBack={onBack}
      title={t("profiles.title")}
      scroll={false}
      actions={
        <>
          <DocsLink href={DOCS_URL} />
          <AddButton
            variant="primary"
            label={t("profiles.new")}
            onClick={() => setEditing({ profile: null })}
          />
        </>
      }
    >
      <Table
        columns={mobile ? columns.slice(0, 2) : columns}
        rows={profiles}
        rowKey={(profile) => String(profile.id)}
        label={t("profiles.title")}
        openOnClick={mobile}
        onRowOpen={(profile) => {
          if (profile.owned) setEditing({ profile });
        }}
        rowActions={actionsFor}
        state={
          loading ? (
            <LoadingState />
          ) : (
            <EmptyState
              icon={KeyIcon}
              title={t(failed ? "profiles.loadFailed" : "profiles.none")}
              action={
                !failed && (
                  <AddButton
                    label={t("profiles.new")}
                    onClick={() => setEditing({ profile: null })}
                  />
                )
              }
            />
          )
        }
      />
    </SubPage>
  );
}
