import type { StatusTone } from "@/components/status-tone";
import { formatDateTime } from "@/lib/format";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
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
import { StatusDot } from "@/components/status";
import { SubPage } from "@/components/sub-page";
import { useConfirm } from "@/components/surface/surface-hooks";
import { Table, type TableColumn } from "@/components/table";
import {
  deleteHostSource,
  getHostSources,
  getHostSourceTypes,
  hostSourceError,
  syncHostSource,
} from "@/api/host-sources-api";
import { useIsMobile } from "@/hooks/use-mobile";
import { useAppJobs } from "@/jobs";
import type { HostSourceInfo, SourceTypeInfo } from "@/types/host-sources";
import { SourceForm } from "./SourceForm";
import type { SourcesRequest } from "../page-requests";

type T = (key: string, params?: Record<string, unknown>) => string;

function statusOf(
  source: HostSourceInfo,
  t: T,
): { tone: StatusTone; text: string } {
  if (source.running) return { tone: "info", text: t("hostSources.syncing") };
  if (!source.available) return { tone: "idle", text: t("hostSources.off") };
  if (source.lastStatus === "error")
    return {
      tone: "bad",
      text: source.lastError
        ? t(source.lastError.key, source.lastError.params)
        : t("hostSources.error.failed"),
    };
  if (source.gone > 0)
    return {
      tone: "warn",
      text: t("hostSources.goneCount", { count: source.gone }),
    };
  if (source.lastStatus === "ok")
    return {
      tone: "ok",
      text: t(source.keepInSync ? "hostSources.inSync" : "hostSources.ok"),
    };
  return { tone: "idle", text: t("hostSources.never") };
}

/** Where hosts are imported from and kept in sync with. */
export function SourcesView({
  request,
  onClose,
}: {
  request: SourcesRequest;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const mobile = useIsMobile();
  const [types, setTypes] = useState<SourceTypeInfo[]>([]);
  const [data, setData] = useState<{
    linked: boolean;
    sources: HostSourceInfo[];
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const [page, setPage] = useState(request);
  useEffect(() => setPage(request), [request]);

  const load = useCallback(async () => {
    try {
      const [nextTypes, next] = await Promise.all([
        getHostSourceTypes(),
        getHostSources(),
      ]);
      setTypes(nextTypes);
      setData(next);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  // A sync is a job, so the list follows them.
  const jobs = useAppJobs()
    .filter((job) => job.kind === "host-source")
    .map((job) => `${job.id}:${job.state}`)
    .join();
  useEffect(() => void load(), [load, jobs]);

  const sync = async (source: HostSourceInfo) => {
    try {
      await syncHostSource(source.id);
    } catch (error) {
      const { message } = hostSourceError(error);
      toast.error(
        message
          ? t(message.key, message.params)
          : t("hostSources.syncFailed", { name: source.name }),
      );
    }
    await load();
  };

  const remove = async (source: HostSourceInfo) => {
    const ok = await confirm({
      title: t("hostSources.removeConfirm", { name: source.name }),
      description: t("hostSources.removeHint"),
      confirmLabel: t("common.remove"),
    });
    if (!ok) return;
    try {
      await deleteHostSource(source.id);
    } catch {
      toast.error(t("hostSources.removeFailed", { name: source.name }));
    }
    await load();
  };

  const loading = !data && !failed;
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
  const typeName = (source: HostSourceInfo) => {
    const type = types.find((entry) => entry.id === source.type);
    return type ? t(type.nameKey) : source.type;
  };
  const columns: TableColumn<HostSourceInfo>[] = [
    {
      id: "name",
      header: t("hostSources.name"),
      width: 180,
      sortValue: (source) => source.name,
      cell: (source) => source.name,
    },
    {
      id: "type",
      header: t("hostSources.type"),
      width: 120,
      sortValue: typeName,
      cell: typeName,
    },
    {
      id: "hosts",
      header: t("hostSources.hosts"),
      width: 80,
      sortValue: (source) => source.hosts,
      cell: (source) => source.hosts,
    },
    {
      id: "last",
      header: t("hostSources.lastSync"),
      width: 170,
      sortValue: (source) => source.lastSyncAt,
      cell: (source) =>
        source.lastSyncAt ? formatDateTime(source.lastSyncAt) : "-",
    },
    {
      id: "status",
      header: t("hostSources.status"),
      minWidth: 110,
      sortValue: (source) => statusOf(source, t).text,
      title: (source) => statusOf(source, t).text,
      cell: (source) => {
        const { tone, text } = statusOf(source, t);
        return (
          <span className="flex min-w-0 items-center gap-2">
            <StatusDot tone={tone} />
            <span className="min-w-0 truncate">{text}</span>
          </span>
        );
      },
    },
  ];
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
          loading ? (
            <LoadingState />
          ) : (
            <EmptyState
              icon={ServerIcon}
              title={t(
                failed
                  ? "hostSources.loadFailed"
                  : data?.linked
                    ? "hostSources.linked"
                    : "hostSources.none",
              )}
              hint={
                failed || data?.linked ? undefined : t("hostSources.noneHint")
              }
              action={
                canAdd && (
                  <AddButton label={t("hostSources.add")} onClick={add} />
                )
              }
            />
          )
        }
      />
    </SubPage>
  );
}
