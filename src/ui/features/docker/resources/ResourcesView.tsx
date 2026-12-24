import React from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { FormFooter } from "@/components/form-row";
import { Button, IconButton } from "@/components/button";
import { InlineView } from "@/components/surface/surface-scope";
import { useConfirm } from "@/components/surface/surface-hooks";
import { EmptyState } from "@/components/empty-state";
import { ErrorLine, FormRow } from "@/components/form-row";
import {
  CodeSquareIcon,
  ContainerIcon,
  FileDirectoryIcon,
  PackageIcon,
  SyncIcon,
  TrashIcon,
} from "@/components/icons";
import { Input } from "@/components/input";
import { TableLayout } from "@/components/layouts/layouts";
import { LoadingState } from "@/components/loading-state";
import { ToolbarSelect } from "@/components/panel-layout";
import { SearchBox } from "@/components/search-box";
import { StatusBadge } from "@/components/status";
import { Table, type TableColumn } from "@/components/table";
import { useAdaptivePolling } from "@/hooks/use-adaptive-polling";
import { useIsMobile } from "@/hooks/use-mobile";
import { getErrorMessage } from "@/lib/error-message";
import { useDockerApi } from "../docker-api";
import { emptyLogin, toLoginChoice } from "../registry/login";
import { LoginFields } from "../registry/LoginFields";
import { RegistryLogins } from "../registry/RegistryLogins";
import type {
  DockerImage,
  DockerNetwork,
  DockerVolume,
  ResourceKind,
} from "../types";

export type ResourceSection = "images" | "volumes" | "networks";

const KIND: Record<ResourceSection, ResourceKind> = {
  images: "image",
  volumes: "volume",
  networks: "network",
};

const NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;
const IMAGE_RE = /^[a-zA-Z0-9][a-zA-Z0-9._\-/:@]{0,254}$/;
const SUBNET_RE = /^[0-9a-fA-F:.]+\/\d{1,3}$/;
const DRIVERS = ["bridge", "overlay", "macvlan", "ipvlan"] as const;

type Row = {
  key: string;
  /** What the remove and inspect actions get. */
  target: string;
  /** Values by column id. */
  values: Record<string, string>;
  search: string;
  inUse: boolean | null;
  removable: boolean;
};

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
  const confirm = useConfirm();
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
  const [saving, setSaving] = React.useState(false);
  const [form, setForm] = React.useState({
    name: "",
    driver: "bridge",
    subnet: "",
  });
  const [inspecting, setInspecting] = React.useState<{
    name: string;
    data: unknown;
  } | null>(null);
  const signatureRef = React.useRef("");
  const [logins, setLogins] = React.useState(false);
  const [login, setLogin] = React.useState(() => emptyLogin());

  React.useEffect(() => {
    setLoaded(false);
    setError(null);
    setFilter("all");
    setSearch("");
    signatureRef.current = "";
  }, [section]);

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

  useAdaptivePolling(
    refresh,
    { minIntervalMs: 10000, maxIntervalMs: 60000, stablePollsPerStep: 3 },
    true,
  );

  const rows: Row[] = React.useMemo(() => {
    if (section === "images") {
      return images.map((image) => {
        const named = image.repository && image.repository !== "<none>";
        const label = named
          ? `${image.repository}:${image.tag}`
          : image.id.slice(0, 12);
        return {
          key: image.id + label,
          target:
            named && image.tag !== "<none>" ? label : image.id.slice(0, 12),
          values: {
            repository: named
              ? image.repository
              : t("docker.resources.untagged"),
            tag: image.tag,
            id: image.id.slice(0, 12),
            size: image.size,
            created: image.created,
          },
          search: `${image.repository} ${image.tag} ${image.id}`,
          inUse: image.inUse,
          removable: true,
        };
      });
    }
    if (section === "volumes") {
      return volumes.map((volume) => ({
        key: volume.name,
        target: volume.name,
        values: {
          name: volume.name,
          driver: volume.driver,
          mountpoint: volume.mountpoint,
        },
        search: volume.name,
        inUse: volume.inUse,
        removable: true,
      }));
    }
    return networks.map((network) => ({
      key: network.id,
      target: network.name,
      values: {
        name: network.name,
        driver: network.driver,
        id: network.id.slice(0, 12),
      },
      search: `${network.name} ${network.id}`,
      inUse: null,
      removable: !network.builtIn,
    }));
  }, [images, networks, section, t, volumes]);

  const MONO = new Set(["id", "mountpoint", "tag"]);
  const ids =
    section === "images"
      ? ["repository", "tag", "id", "size", "created"]
      : section === "volumes"
        ? ["name", "driver", "mountpoint"]
        : ["name", "driver", "id"];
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
    ...ids.map((id, index): TableColumn<Row> => ({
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

  // Named volumes get a question of their own that lists them. Podman and
  // old Docker would otherwise remove them with the unnamed ones.
  const pruneVolumes = async () => {
    const unused = volumes.filter((volume) => !volume.inUse);
    const anonymous = unused.filter((volume) =>
      /^[0-9a-f]{64}$/.test(volume.name),
    );
    const named = unused
      .filter((volume) => !anonymous.includes(volume))
      .map((volume) => volume.name);
    const run = async (
      which: "unnamed-volumes" | "named-volumes",
      names?: string[],
    ) => {
      setBusy("prune");
      try {
        const result = await docker.pruneDisk(sessionId, which, names);
        toast.success(
          t("docker.disk.removed", { count: result.removed.length }),
        );
        void refresh();
      } catch (err) {
        toast.error(getErrorMessage(err, t("docker.disk.pruneFailed")));
      } finally {
        setBusy(null);
      }
    };
    if (
      anonymous.length > 0 &&
      (await confirm({
        title: t("docker.disk.confirm.unnamed-volumes", {
          count: anonymous.length,
        }),
        confirmLabel: t("docker.resources.prune"),
        cancelLabel: t("common.cancel"),
      }))
    ) {
      await run("unnamed-volumes");
    }
    if (
      named.length > 0 &&
      (await confirm({
        title: t("docker.disk.confirm.named-volumes", { count: named.length }),
        description: (
          <ul className="max-h-list overflow-auto font-mono text-small text-fg">
            {named.map((name) => (
              <li key={name} className="break-all">
                {name}
              </li>
            ))}
          </ul>
        ),
        confirmLabel: t("docker.resources.prune"),
        cancelLabel: t("common.cancel"),
      }))
    ) {
      await run("named-volumes", named);
    }
    if (anonymous.length === 0 && named.length === 0) {
      toast.info(t("docker.disk.nothing"));
    }
  };

  const prune = () => {
    // Windows hosts have no disk use, so they keep the plain prune.
    if (kind === "volume" && onCreateContainer) return void pruneVolumes();
    void confirm({
      title: t(`docker.resources.${kind}.confirmPrune`),
      confirmLabel: t("docker.resources.prune"),
      cancelLabel: t("common.cancel"),
    }).then((ok) => {
      if (!ok) return;
      if (kind === "image") {
        void runAction("prune-images", { all: true }, "prune");
      } else if (kind === "volume") {
        void runAction("prune-volumes", {}, "prune");
      } else {
        void runAction("prune-networks", {}, "prune");
      }
    });
  };

  const inspect = async (row: Row) => {
    try {
      const data = await docker.inspectResource(sessionId, kind, row.target);
      setInspecting({ name: row.target, data });
    } catch (err) {
      toast.error(getErrorMessage(err, t("docker.resources.inspectFailed")));
    }
  };

  const formValid =
    kind === "image"
      ? IMAGE_RE.test(form.name)
      : NAME_RE.test(form.name) &&
        (kind !== "network" || !form.subnet || SUBNET_RE.test(form.subnet));

  const create = async () => {
    setSaving(true);
    const ok =
      kind === "image"
        ? await runAction(
            "pull-image",
            { image: form.name.trim(), login: toLoginChoice(login) },
            "create",
          )
        : kind === "volume"
          ? await runAction("create-volume", { name: form.name }, "create")
          : await runAction(
              "create-network",
              {
                name: form.name,
                driver: form.driver,
                subnet: form.subnet.trim() || undefined,
              },
              "create",
            );
    setSaving(false);
    if (ok) {
      setCreating(false);
      setForm({ name: "", driver: "bridge", subnet: "" });
      setLogin(emptyLogin());
    }
  };

  return (
    <>
      <TableLayout
        actions={
          <>
            {nav}
            <Button variant="primary" onClick={() => setCreating(true)}>
              {t(`docker.resources.${kind}.add`)}
            </Button>
            <Button busy={busy === "prune"} onClick={prune}>
              {t("docker.resources.prune")}
            </Button>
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
            ...(row.removable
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
      <InlineView
        open={creating}
        onOpenChange={setCreating}
        title={t(`docker.resources.${kind}.add`)}
        footer={
          <FormFooter
            onCancel={() => setCreating(false)}
            onSave={() => void create()}
            saveLabel={t(`docker.resources.${kind}.save`)}
            cancelLabel={t("common.cancel")}
            saving={saving}
            disabled={!formValid}
          />
        }
      >
        <div className="flex flex-col gap-3 p-4">
          <FormRow
            label={
              kind === "image"
                ? t("docker.resources.image.ref")
                : t("docker.name")
            }
            htmlFor="docker-resource-name"
            hint={
              kind === "image" ? t("docker.resources.image.refHint") : undefined
            }
          >
            <Input
              id="docker-resource-name"
              autoFocus
              value={form.name}
              onChange={(event) =>
                setForm((current) => ({ ...current, name: event.target.value }))
              }
              placeholder={kind === "image" ? "nginx:latest" : "app-data"}
              spellCheck={false}
              className="font-mono"
            />
          </FormRow>
          {kind === "image" && onCreateContainer && (
            <LoginFields value={login} onChange={setLogin} />
          )}
          {kind === "network" && (
            <>
              <FormRow label={t("docker.resources.driver")}>
                <ToolbarSelect
                  value={form.driver}
                  onChange={(driver) =>
                    setForm((current) => ({ ...current, driver }))
                  }
                  label={t("docker.resources.driver")}
                  options={DRIVERS.map((driver) => ({
                    value: driver,
                    label: driver,
                  }))}
                />
              </FormRow>
              <FormRow
                label={t("docker.resources.network.subnet")}
                htmlFor="docker-network-subnet"
              >
                <Input
                  id="docker-network-subnet"
                  value={form.subnet}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      subnet: event.target.value,
                    }))
                  }
                  placeholder="10.20.0.0/24"
                  spellCheck={false}
                  className="font-mono"
                />
              </FormRow>
            </>
          )}
        </div>
      </InlineView>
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
