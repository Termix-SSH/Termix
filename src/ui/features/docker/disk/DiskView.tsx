import React from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { Button, IconButton } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { ErrorLine } from "@/components/form-row";
import { DatabaseIcon, SyncIcon } from "@/components/icons";
import { TableLayout } from "@/components/layouts/layouts";
import { List, ListRow } from "@/components/list";
import { LoadingState } from "@/components/loading-state";
import { StatusBadge } from "@/components/status";
import { InlineView } from "@/components/surface/surface-scope";
import { useCarefulConfirm } from "@/components/surface/careful-confirm";
import { Table, type TableColumn } from "@/components/table";
import { useIsMobile } from "@/hooks/use-mobile";
import { getErrorMessage } from "@/lib/error-message";
import { formatBytes } from "@/lib/format";
import type { DiskUsage } from "@/types/docker-disk";
import { useDockerApi } from "../docker-api";
import { diskRows, unusedVolumes, type DiskRow } from "./disk-rows";

interface Item {
  key: string;
  name: string;
  size: number;
  used: boolean;
  kept?: boolean;
}

function itemsOf(usage: DiskUsage, family: DiskRow["family"]): Item[] {
  if (family === "images") {
    return usage.images.map((image) => ({
      key: `${image.id}-${image.repository}:${image.tag}`,
      name:
        image.repository === "<none>"
          ? image.id
          : `${image.repository}:${image.tag}`,
      size: image.size,
      used: image.containers > 0,
      kept: image.kept,
    }));
  }
  if (family === "containers") {
    return usage.containers.map((container) => ({
      key: container.id,
      name: container.name,
      size: container.size,
      used: container.running,
    }));
  }
  if (family === "volumes") {
    return usage.volumes.map((volume) => ({
      key: volume.name,
      name: volume.name,
      size: volume.size,
      used: volume.links > 0,
    }));
  }
  return [];
}

/** What Docker keeps on disk, and the prunes that free it. */
export function DiskView({
  sessionId,
  nav,
}: {
  sessionId: string;
  nav: React.ReactNode;
}) {
  const { t } = useTranslation();
  const docker = useDockerApi();
  const { confirm } = useCarefulConfirm();
  const isMobile = useIsMobile();
  const [usage, setUsage] = React.useState<DiskUsage | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [listing, setListing] = React.useState<DiskRow["family"] | null>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      setUsage(await docker.diskUsage(sessionId));
      setError(null);
    } catch (err) {
      setError(getErrorMessage(err, t("docker.disk.failed")));
    } finally {
      setLoading(false);
    }
  }, [docker, sessionId, t]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const rows = usage ? diskRows(usage) : [];
  const nameOf = (row: DiskRow) => t(`docker.disk.kind.${row.kind}`);

  const prune = async (row: DiskRow) => {
    if (!usage) return;
    // Named volumes hold data someone chose to keep, so they are listed.
    const names =
      row.kind === "named-volumes"
        ? unusedVolumes(usage, true).map((volume) => volume.name)
        : undefined;
    const ok = await confirm({
      title: t(`docker.disk.confirm.${row.kind}`, { count: row.unused }),
      description: names ? (
        <ul className="max-h-list overflow-auto font-mono text-small text-fg">
          {names.map((name) => (
            <li key={name} className="break-all">
              {name}
            </li>
          ))}
        </ul>
      ) : undefined,
      confirmLabel: t("docker.disk.prune"),
      cancelLabel: t("common.cancel"),
    });
    if (!ok) return;
    setBusy(row.kind);
    try {
      const result = await docker.pruneDisk(sessionId, row.kind, names);
      toast.success(
        result.freed
          ? t("docker.disk.freed", { size: result.freed })
          : t("docker.disk.removed", { count: result.removed.length }),
      );
      await load();
    } catch (err) {
      toast.error(getErrorMessage(err, t("docker.disk.pruneFailed")));
    } finally {
      setBusy(null);
    }
  };

  const pruneButton = (row: DiskRow) => (
    <Button
      // No box inside a row: its lines would double the row's.
      variant="ghost"
      className="text-fg"
      busy={busy === row.kind}
      disabled={!!busy || row.unused === 0}
      onClick={(event) => {
        event.stopPropagation();
        void prune(row);
      }}
    >
      {t("docker.disk.prune")}
    </Button>
  );

  const size = (bytes: number) => formatBytes(bytes);
  const columns: TableColumn<DiskRow>[] = [
    {
      id: "kind",
      header: t("docker.disk.what"),
      width: 240,
      cell: (row) => <span className="truncate">{nameOf(row)}</span>,
    },
    {
      id: "total",
      header: t("docker.disk.total"),
      width: 110,
      align: "end",
      mono: true,
      dim: true,
      cell: (row) => size(row.total),
    },
    {
      id: "unused",
      header: t("docker.disk.unused"),
      width: 100,
      align: "end",
      mono: true,
      dim: true,
      cell: (row) => String(row.unused),
    },
    {
      id: "frees",
      header: t("docker.disk.frees"),
      width: 110,
      align: "end",
      mono: true,
      cell: (row) => size(row.frees),
    },
    {
      id: "actions",
      header: "",
      width: 100,
      align: "end",
      cell: pruneButton,
    },
  ];

  const empty =
    loading && !usage ? (
      <LoadingState label={t("docker.disk.loading")} />
    ) : error ? null : (
      <EmptyState icon={DatabaseIcon} title={t("docker.disk.empty")} />
    );
  const open = (row: DiskRow) => {
    if (row.family !== "buildCache") setListing(row.family);
  };
  const items = usage && listing ? itemsOf(usage, listing) : [];

  return (
    <>
      <TableLayout
        actions={nav}
        end={
          <IconButton
            label={t("docker.refresh")}
            busy={loading}
            onClick={() => void load()}
          >
            <SyncIcon />
          </IconButton>
        }
      >
        {error && (
          <div className="p-3">
            <ErrorLine>{error}</ErrorLine>
          </div>
        )}
        {isMobile ? (
          <List fill label={t("docker.disk.title")} empty={empty}>
            {rows.map((row) => (
              <ListRow
                key={row.kind}
                title={nameOf(row)}
                meta={t("docker.disk.canFree", { size: size(row.frees) })}
                end={pruneButton(row)}
                onSelect={() => open(row)}
              />
            ))}
          </List>
        ) : (
          <Table
            columns={columns}
            rows={rows}
            rowKey={(row) => row.kind}
            label={t("docker.disk.title")}
            openOnClick
            onRowOpen={open}
            state={empty}
          />
        )}
      </TableLayout>
      <InlineView
        open={listing !== null}
        onOpenChange={(next) => {
          if (!next) setListing(null);
        }}
        title={listing ? t(`docker.disk.family.${listing}`) : ""}
      >
        <div className="flex flex-col p-2">
          {items.map((item) => (
            <div
              key={item.key}
              className="flex min-h-row items-center gap-2 px-2"
            >
              <span className="min-w-0 flex-1 truncate font-mono text-small text-fg">
                {item.name}
              </span>
              {item.kept && (
                <StatusBadge tone="warn">{t("docker.disk.kept")}</StatusBadge>
              )}
              <StatusBadge tone={item.used ? "ok" : "idle"}>
                {item.used
                  ? t("docker.resources.inUse")
                  : t("docker.resources.unused")}
              </StatusBadge>
              <span className="w-short-field shrink-0 text-end font-mono text-small text-fg-dim">
                {size(item.size)}
              </span>
            </div>
          ))}
        </div>
      </InlineView>
    </>
  );
}
