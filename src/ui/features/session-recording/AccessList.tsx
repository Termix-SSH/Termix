import { useEffect, useState } from "react";
import { useTranslation } from "@/app-api";
import { EmptyState } from "@/components/empty-state";
import { LoadingState } from "@/components/loading-state";
import { InlineView } from "@/components/surface/surface-scope";
import { Table } from "@/components/table";
import { listAccess, type RecordingAccess } from "./recordings-api";

/** Who opened a recording, the newest first. */
export function AccessList({
  id,
  onClose,
}: {
  id: number;
  onClose: () => void;
}) {
  const { t, language } = useTranslation();
  const [rows, setRows] = useState<RecordingAccess[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    listAccess(id)
      .then(setRows)
      .catch(() => setFailed(true));
  }, [id]);

  const time = new Intl.DateTimeFormat(language, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return (
    <InlineView
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("player.access")}
      bare
      scroll={false}
    >
      <Table
        columns={[
          {
            id: "username",
            header: t("list.person"),
            width: 160,
            cell: (row) => row.username ?? "",
          },
          {
            id: "action",
            header: t("access.action"),
            width: 160,
            cell: (row) => t(`access.${row.action}`),
          },
          {
            id: "at",
            header: t("access.time"),
            dim: true,
            cell: (row) => time.format(new Date(row.at)),
          },
        ]}
        rows={rows ?? []}
        rowKey={(row) => String(row.id)}
        label={t("player.access")}
        state={
          failed ? (
            <EmptyState title={t("list.loadFailed")} />
          ) : !rows ? (
            <LoadingState />
          ) : rows.length === 0 ? (
            <EmptyState title={t("access.nobody")} />
          ) : undefined
        }
      />
    </InlineView>
  );
}
