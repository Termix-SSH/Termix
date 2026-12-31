import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AddButton } from "@/components/button";
import { DocsLink } from "@/components/docs-link";
import { EmptyState } from "@/components/empty-state";
import {
  PencilIcon,
  ServerIcon,
  SyncIcon,
  TrashIcon,
} from "@/components/icons";
import { LoadingState } from "@/components/loading-state";
import { SubPage } from "@/components/sub-page";
import { Table } from "@/components/table";
import { useIsMobile } from "@/hooks/use-mobile";
import { sourceColumns } from "./source-columns";
import { SourceForm } from "./SourceForm";
import { useHostSources } from "./use-host-sources";
import type { SourcesRequest } from "../page-requests";

/** Where hosts are imported from and kept in sync with. */
export function SourcesView({
  request,
  onClose,
}: {
  request: SourcesRequest;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const mobile = useIsMobile();
  const { types, data, failed, load, sync, remove } = useHostSources();
  const [page, setPage] = useState(request);
  useEffect(() => setPage(request), [request]);

  if (page.view !== "list" && data && !data.linked) {
    const source =
      page.view === "edit"
        ? (data.sources.find((entry) => entry.id === page.sourceId) ?? null)
        : null;
    if (page.view === "add" || source) {
      // Opened from outside the list, so it goes back there.
      const back = () =>
        request.view === "list" ? setPage({ view: "list" }) : onClose();
      return (
        <SourceForm
          key={source?.id ?? JSON.stringify(page)}
          types={types}
          type={page.view === "add" ? page.type : undefined}
          preset={page.view === "add" ? page.config : undefined}
          source={source}
          onCancel={back}
          onSaved={() => {
            back();
            void load();
          }}
        />
      );
    }
  }

  const add = () => setPage({ view: "add", type: "" });
  const columns = sourceColumns(types, t);
  const canAdd = types.length > 0 && data !== null && !data.linked;

  return (
    <SubPage
      onBack={onClose}
      title={t("hostSources.title")}
      scroll={false}
      actions={
        <>
          <DocsLink core="importExport" />
          {canAdd && (
            <AddButton
              variant="primary"
              label={t("hostSources.add")}
              onClick={add}
            />
          )}
        </>
      }
    >
      <Table
        columns={
          mobile
            ? columns.filter(({ id }) => id === "name" || id === "status")
            : columns
        }
        rows={data?.linked ? [] : (data?.sources ?? [])}
        rowKey={(source) => String(source.id)}
        label={t("hostSources.title")}
        openOnClick={mobile}
        onRowOpen={(source) => {
          if (source.available) setPage({ view: "edit", sourceId: source.id });
        }}
        rowActions={(source) => [
          {
            id: "sync",
            label: t("hostSources.syncNow"),
            icon: <SyncIcon />,
            disabled: source.running || !source.available,
            onSelect: () => void sync(source),
          },
          {
            id: "edit",
            label: t("common.edit"),
            icon: <PencilIcon />,
            disabled: !source.available,
            onSelect: () => setPage({ view: "edit", sourceId: source.id }),
          },
          {
            id: "remove",
            label: t("common.remove"),
            icon: <TrashIcon />,
            danger: true,
            separator: true,
            onSelect: () => void remove(source),
          },
        ]}
        state={
          <NoSources
            loading={!data && !failed}
            failed={failed}
            linked={!!data?.linked}
            onAdd={canAdd ? add : undefined}
          />
        }
      />
    </SubPage>
  );
}

/** What the table shows with no rows. */
function NoSources({
  loading,
  failed,
  linked,
  onAdd,
}: {
  loading: boolean;
  failed: boolean;
  linked: boolean;
  onAdd?: () => void;
}) {
  const { t } = useTranslation();
  if (loading) return <LoadingState />;
  const title = linked ? "hostSources.linked" : "hostSources.none";
  return (
    <EmptyState
      icon={ServerIcon}
      title={t(failed ? "hostSources.loadFailed" : title)}
      hint={failed || linked ? undefined : t("hostSources.noneHint")}
      action={
        onAdd && <AddButton label={t("hostSources.add")} onClick={onAdd} />
      }
    />
  );
}
