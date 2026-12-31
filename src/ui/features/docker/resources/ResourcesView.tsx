import React from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { Button, IconButton } from "@/components/button";
import { InlineView } from "@/components/surface/surface-scope";
import { useCarefulConfirm } from "@/components/surface/careful-confirm";
import { EmptyState } from "@/components/empty-state";
import { ErrorLine } from "@/components/form-row";
import {
  CodeSquareIcon,
  ContainerIcon,
  FileDirectoryIcon,
  PackageIcon,
  SyncIcon,
  TrashIcon,
} from "@/components/icons";
import { TableLayout } from "@/components/layouts/layouts";
import { LoadingState } from "@/components/loading-state";
import { ToolbarSelect } from "@/components/panel-layout";
import { SearchBox } from "@/components/search-box";
import { StatusBadge } from "@/components/status";
import { Table, type TableColumn } from "@/components/table";
import { useIsMobile } from "@/hooks/use-mobile";
import { getErrorMessage } from "@/lib/error-message";
import { useDockerApi } from "../docker-api";
import { RegistryLogins } from "../registry/RegistryLogins";
import type {
  DockerImage,
  DockerNetwork,
  DockerVolume,
  ResourceKind,
} from "../types";
import { useDockerPolling } from "../use-docker-polling";
import { useCanChange } from "../can-change";
import { AddResource } from "./AddResource";
import {
  COLUMN_IDS,
  resourceRows,
  type ResourceSection,
  type Row,
} from "./resource-rows";
import { usePrune } from "./use-prune";

const KIND: Record<ResourceSection, ResourceKind> = {
  images: "image",
  volumes: "volume",
  networks: "network",
};

const MONO = new Set(["id", "mountpoint", "tag"]);

interface ResourcesViewProps {
  sessionId: string;
  section: ResourceSection;
  nav: React.ReactNode;
  /** Missing where the host can't make containers. */
  onCreateContainer?: (image: string) => void;
  /** Opens a volume's or an image's files; missing when it can't be done. */
  onBrowse?: (name: string) => void;
}

/** Images, volumes or networks of a host, with add, inspect, remove and prune. */
export function ResourcesView({
  sessionId,
  section,
  nav,
  onCreateContainer,
  onBrowse,
}: ResourcesViewProps): React.ReactElement {
  const { t } = useTranslation();
  const docker = useDockerApi();
  const { confirm } = useCarefulConfirm();
  const canChange = useCanChange();
  const isMobile = useIsMobile();
  const kind = KIND[section];
  const [images, setImages] = React.useState<DockerImage[]>([]);
  const [volumes, setVolumes] = React.useState<DockerVolume[]>([]);
  const [networks, setNetworks] = React.useState<DockerNetwork[]>([]);
  const [loaded, setLoaded] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState("");
  const [filter, setFilter] = React.useState("all");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [creating, setCreating] = React.useState(false);
  const [inspecting, setInspecting] = React.useState<{
    name: string;
    data: unknown;
  } | null>(null);
  const signatureRef = React.useRef("");
  const [logins, setLogins] = React.useState(false);

  const refresh = React.useCallback(async () => {
    try {
      let data: unknown;
      if (section === "images") {
        data = await docker.listImages(sessionId);
        setImages(data as DockerImage[]);
      } else if (section === "volumes") {
        data = await docker.listVolumes(sessionId);
        setVolumes(data as DockerVolume[]);
      } else {
        data = await docker.listNetworks(sessionId);
        setNetworks(data as DockerNetwork[]);
      }
      const signature = JSON.stringify(data);
      const changed = signature !== signatureRef.current;
      signatureRef.current = signature;
      setError(null);
      return changed;
    } catch (err) {
      setError(getErrorMessage(err, t("docker.resources.listFailed")));
      return false;
    } finally {
      setLoaded(true);
    }
  }, [docker, section, sessionId, t]);

  useDockerPolling(refresh, {
    minIntervalMs: 10000,
    maxIntervalMs: 60000,
    stablePollsPerStep: 3,
  });

  const resources = React.useMemo(
    () => ({ images, volumes, networks }),
    [images, volumes, networks],
  );
  const rows = React.useMemo(
    () => resourceRows(section, resources, t),
    [resources, section, t],
  );

  const HEADER: Record<string, string> = {
    repository: t("docker.resources.repository"),
    tag: t("docker.resources.tag"),
    id: t("docker.resources.id"),
    size: t("docker.resources.size"),
    created: t("docker.resources.created"),
    name: t("docker.name"),
    driver: t("docker.resources.driver"),
    mountpoint: t("docker.resources.mountpoint"),
  };
  const columns: TableColumn<Row>[] = [
    ...COLUMN_IDS[section].map((id, index): TableColumn<Row> => ({
      id,
      header: HEADER[id],
      width: index === 0 ? 240 : 140,
      mono: MONO.has(id),
      dim: index > 0,
      sortValue: (row) => row.values[id],
      cell: (row) => <span className="truncate">{row.values[id]}</span>,
    })),
    ...(kind !== "network"
      ? [
          {
            id: "usage",
            header: t("docker.resources.usage"),
            width: 100,
            sortValue: (row: Row) => (row.inUse ? 1 : 0),
            cell: (row: Row) => (
              <StatusBadge tone={row.inUse ? "ok" : "idle"}>
                {row.inUse
                  ? t("docker.resources.inUse")
                  : t("docker.resources.unused")}
              </StatusBadge>
            ),
          },
        ]
      : []),
  ];

  const needle = search.trim().toLowerCase();
  const visible = rows.filter((row) => {
    if (needle && !row.search.toLowerCase().includes(needle)) return false;
    if (filter === "used") return row.inUse === true;
    if (filter === "unused") return row.inUse === false;
    return true;
  });

  const runAction = async (
    action: Parameters<typeof docker.resourceAction>[1],
    body: Parameters<typeof docker.resourceAction>[2],
    key: string,
  ): Promise<boolean> => {
    setBusy(key);
    try {
      const result = await docker.resourceAction(sessionId, action, body);
      if (result.message) toast.success(result.message);
      void refresh();
      return true;
    } catch (err) {
      toast.error(getErrorMessage(err, t("docker.resources.actionFailed")));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const remove = (row: Row) => {
    void confirm({
      title: t(`docker.resources.${kind}.confirmRemove`, { name: row.target }),
      confirmLabel: t("common.remove"),
      cancelLabel: t("common.cancel"),
    }).then((ok) => {
      if (!ok) return;
      if (kind === "image") {
        void runAction("remove-image", { image: row.target }, row.key);
      } else if (kind === "volume") {
        void runAction("remove-volume", { name: row.target }, row.key);
      } else {
        void runAction("remove-network", { name: row.target }, row.key);
      }
    });
  };

  const { prune, pruning } = usePrune({
    sessionId,
    section,
    resources,
    listsVolumes: !!onCreateContainer,
    onDone: () => void refresh(),
    runAction,
  });

  const inspect = async (row: Row) => {
    try {
      const data = await docker.inspectResource(sessionId, kind, row.target);
      setInspecting({ name: row.target, data });
    } catch (err) {
      toast.error(getErrorMessage(err, t("docker.resources.inspectFailed")));
    }
  };

  return (
    <>
      <TableLayout
        actions={
          <>
            {nav}
            {canChange && (
              <>
                <Button variant="primary" onClick={() => setCreating(true)}>
                  {t(`docker.resources.${kind}.add`)}
                </Button>
                <Button
                  busy={pruning || busy === "prune"}
                  onClick={() => void prune()}
                >
                  {t("docker.resources.prune")}
                </Button>
              </>
            )}
            {kind === "image" && onCreateContainer && (
              <Button onClick={() => setLogins(true)}>
                {t("docker.registry.title")}
              </Button>
            )}
          </>
        }
        end={
          <>
            <SearchBox
              value={search}
              onChange={setSearch}
              placeholder={t("docker.resources.search")}
            />
            {kind !== "network" && (
              <ToolbarSelect
                value={filter}
                onChange={setFilter}
                label={t("docker.resources.usage")}
                options={[
                  { value: "all", label: t("docker.resources.all") },
                  { value: "used", label: t("docker.resources.inUse") },
                  { value: "unused", label: t("docker.resources.unused") },
                ]}
              />
            )}
            <IconButton
              label={t("docker.refresh")}
              onClick={() => void refresh()}
            >
              <SyncIcon />
            </IconButton>
          </>
        }
      >
        {error && loaded && (
          <div className="p-3">
            <ErrorLine>{error}</ErrorLine>
          </div>
        )}
        <Table
          columns={isMobile ? columns.slice(0, 1) : columns}
          rows={visible}
          rowKey={(row) => row.key}
          label={t(`docker.resources.${kind}.title`)}
          openOnClick={isMobile}
          onRowOpen={(row) => void inspect(row)}
          rowActions={(row) => [
            ...(kind === "image" && onCreateContainer
              ? [
                  {
                    id: "create",
                    label: t("docker.create.title"),
                    icon: <ContainerIcon />,
                    onSelect: () => onCreateContainer(row.target),
                  },
                ]
              : []),
            ...(kind !== "network" && onBrowse
              ? [
                  {
                    id: "files",
                    label: t("docker.files.browse"),
                    icon: <FileDirectoryIcon />,
                    onSelect: () => onBrowse(row.target),
                  },
                ]
              : []),
            {
              id: "inspect",
              label: t("docker.resources.inspect"),
              icon: <CodeSquareIcon />,
              onSelect: () => void inspect(row),
            },
            ...(row.removable && canChange
              ? [
                  {
                    id: "remove",
                    label: t("common.remove"),
                    icon: <TrashIcon />,
                    danger: true,
                    separator: true,
                    disabled: busy === row.key,
                    onSelect: () => remove(row),
                  },
                ]
              : []),
          ]}
          state={
            !loaded ? (
              <LoadingState label={t("docker.resources.loading")} />
            ) : error ? null : (
              <EmptyState
                icon={PackageIcon}
                title={
                  rows.length === 0
                    ? t(`docker.resources.${kind}.empty`)
                    : t("docker.resources.noMatches")
                }
              />
            )
          }
        />
      </TableLayout>
      <AddResource
        kind={kind}
        open={creating}
        onOpenChange={setCreating}
        offersLogin={!!onCreateContainer}
        runAction={runAction}
      />
      {kind === "image" && (
        <RegistryLogins
          sessionId={sessionId}
          open={logins}
          onOpenChange={setLogins}
        />
      )}
      <InlineView
        open={inspecting !== null}
        onOpenChange={(open) => {
          if (!open) setInspecting(null);
        }}
        title={inspecting?.name ?? ""}
      >
        <pre
          tabIndex={0}
          translate="no"
          className="overflow-auto p-3 font-mono text-small text-fg"
        >
          {inspecting ? JSON.stringify(inspecting.data, null, 2) : ""}
        </pre>
      </InlineView>
    </>
  );
}
