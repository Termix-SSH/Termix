import type { StatusTone } from "@/components/status-tone";
import { StatusDot } from "@/components/status";
import type { TableColumn } from "@/components/table";
import { formatDateTime } from "@/lib/format";
import type { HostSourceInfo, SourceTypeInfo } from "@/types/host-sources";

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

export function sourceColumns(
  types: SourceTypeInfo[],
  t: T,
): TableColumn<HostSourceInfo>[] {
  const typeName = (source: HostSourceInfo) => {
    const type = types.find((entry) => entry.id === source.type);
    return type ? t(type.nameKey) : source.type;
  };
  return [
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
}
