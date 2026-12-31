import { Badge } from "@/components/badge";
import type { TableColumn } from "@/components/table";
import { formatBytes, formatDateTime } from "@/lib/format";
import type { Recording } from "@/types/session-recording/api";
import { clock, typeName } from "./format";

type Translate = (key: string) => string;

/** What the list shows about each recording. */
export function recordingColumns(
  t: Translate,
  { isMobile, everyone }: { isMobile: boolean; everyone: boolean },
): TableColumn<Recording>[] {
  const columns: TableColumn<Recording>[] = [
    {
      id: "target",
      header: t("list.host"),
      width: isMobile ? 170 : 240,
      sortValue: (recording) => recording.target,
      title: (recording) => recording.target ?? undefined,
      cell: (recording) => (
        <span className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 truncate">
            {recording.target ?? t("list.noHost")}
          </span>
          {!recording.endedAt && <Badge>{t("list.live")}</Badge>}
          {recording.hold && <Badge>{t("list.onHold")}</Badge>}
        </span>
      ),
    },
    {
      id: "protocol",
      header: t("list.type"),
      width: 110,
      dim: true,
      sortValue: (recording) => recording.protocol,
      cell: (recording) => typeName(recording.protocol, t),
    },
    {
      id: "username",
      header: t("list.person"),
      width: 160,
      dim: true,
      sortValue: (recording) => recording.username,
      cell: (recording) => recording.username ?? "",
    },
    {
      id: "startedAt",
      header: t("list.started"),
      width: 180,
      dim: true,
      sortValue: (recording) => recording.startedAt,
      cell: (recording) => formatDateTime(recording.startedAt),
    },
    {
      id: "duration",
      header: t("list.length"),
      width: 100,
      dim: true,
      sortValue: (recording) => recording.duration,
      cell: (recording) =>
        recording.duration === null ? "" : clock(recording.duration * 1000),
    },
    {
      id: "sizeBytes",
      header: t("list.size"),
      width: 100,
      dim: true,
      sortValue: (recording) => recording.sizeBytes,
      cell: (recording) =>
        recording.sizeBytes === null ? "" : formatBytes(recording.sizeBytes),
    },
  ];
  return columns.filter(({ id }) => {
    if (id === "username" && !everyone) return false;
    return !isMobile || id === "target" || id === "startedAt";
  });
}
