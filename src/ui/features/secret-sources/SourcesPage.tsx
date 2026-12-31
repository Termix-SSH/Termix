import { useState } from "react";
import { toast } from "sonner";
import { usePluginApi, useTabs, useTranslation } from "@/app-api";
import { AddButton } from "@/components/button";
import { DocsLink } from "@/components/docs-link";
import { EmptyState } from "@/components/empty-state";
import {
  CheckCircleIcon,
  KeyIcon,
  LockIcon,
  PencilIcon,
  TrashIcon,
} from "@/components/icons";
import { LoadingState } from "@/components/loading-state";
import type { RowAction } from "@/components/row-actions";
import { SubPage } from "@/components/sub-page";
import { useConfirm } from "@/components/surface/surface-hooks";
import { Table, type TableColumn } from "@/components/table";
import { useIsMobile } from "@/hooks/use-mobile";
import { SourceForm } from "./SourceForm";
import {
  isPerUserKind,
  SOURCES_CHANGED_EVENT,
  UNLOCK_TAB_ID,
  type SecretSource,
} from "./types";
import { apiErrorMessage } from "@/lib/error-message";
import { useSources } from "./use-sources";

const DOCS_URL = "https://docs.termix.site/plugins/secret-sources";

/** Secret sources, opened over the Credentials list. */
export function SourcesPage({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation();
  const api = usePluginApi();
  const tabs = useTabs();
  const confirm = useConfirm();
  const mobile = useIsMobile();
  const { sources, loading, failed } = useSources();
  const [editing, setEditing] = useState<{
    source: SecretSource | null;
  } | null>(null);

  const test = async (source: SecretSource) => {
    try {
      const { data } = await api.post<{
        ok: boolean;
        detail?: string;
        error?: string;
      }>(`/${source.id}/test`);
      if (data.ok) toast.success(data.detail ?? t("testPassed"));
      else toast.error(data.error ?? t("testFailed"));
    } catch (error) {
      toast.error(apiErrorMessage(error, t("testFailed")));
    }
  };

  const remove = async (source: SecretSource) => {
    const ok = await confirm({
      title: t("deleteConfirm", { name: source.name }),
      confirmLabel: t("common.delete"),
    });
    if (!ok) return;
    try {
      await api.delete(`/${source.id}`);
      toast.success(t("deleted"));
      window.dispatchEvent(new Event(SOURCES_CHANGED_EVENT));
    } catch (error) {
      toast.error(apiErrorMessage(error, t("deleteFailed")));
    }
  };

  // Only the owner changes a source.
  const actionsFor = (source: SecretSource): RowAction[] => [
    {
      id: "test",
      label: t("test"),
      icon: <CheckCircleIcon />,
      onSelect: () => void test(source),
    },
    ...(isPerUserKind(source.kind)
      ? [
          {
            id: "unlock",
            label: t("unlock.toggle"),
            icon: <LockIcon />,
            onSelect: () => tabs.openSingletonTab(UNLOCK_TAB_ID),
          },
        ]
      : []),
    ...(source.owned
      ? [
          {
            id: "edit",
            label: t("common.edit"),
            icon: <PencilIcon />,
            onSelect: () => setEditing({ source }),
          },
        ]
      : []),
    ...(source.owned
      ? [
          {
            id: "delete",
            label: t("common.delete"),
            icon: <TrashIcon />,
            danger: true,
            separator: true,
            onSelect: () => void remove(source),
          },
        ]
      : []),
  ];

  const columns: TableColumn<SecretSource>[] = [
    {
      id: "name",
      header: t("name"),
      width: 240,
      sortValue: (source) => source.name.toLocaleLowerCase(),
      cell: (source) => (
        <div className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 truncate">{source.name}</span>
          {source.shared && (
            <span className="shrink-0 text-small text-fg-dim">
              {t("shared")}
            </span>
          )}
        </div>
      ),
    },
    {
      id: "kind",
      header: t("kindLabel"),
      width: 260,
      sortValue: (source) => source.kind,
      cell: (source) => t(`kinds.${source.kind}`),
    },
    {
      id: "address",
      header: t("serverUrlLabel"),
      sortValue: (source) => source.baseUrl,
      cell: (source) => source.baseUrl,
      mono: true,
    },
  ];

  if (editing) {
    return (
      <SourceForm source={editing.source} onDone={() => setEditing(null)} />
    );
  }

  return (
    <SubPage
      onBack={onBack}
      title={t("title")}
      scroll={false}
      actions={
        <>
          <DocsLink href={DOCS_URL} />
          <AddButton
            variant="primary"
            label={t("new")}
            onClick={() => setEditing({ source: null })}
          />
        </>
      }
    >
      <Table
        columns={mobile ? columns.slice(0, 2) : columns}
        rows={sources}
        rowKey={(source) => source.id}
        label={t("title")}
        openOnClick={mobile}
        onRowOpen={(source) => {
          if (source.owned) setEditing({ source });
        }}
        rowActions={actionsFor}
        state={
          loading ? (
            <LoadingState />
          ) : (
            <EmptyState
              icon={KeyIcon}
              title={t(failed ? "loadFailed" : "none")}
              action={
                !failed && (
                  <AddButton
                    label={t("new")}
                    onClick={() => setEditing({ source: null })}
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
