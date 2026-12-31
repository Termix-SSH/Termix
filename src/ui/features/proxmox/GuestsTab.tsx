import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  useHosts,
  useTranslation,
  type PluginHostRecord,
  type TabProps,
} from "@/app-api";
import { AddButton, Button, IconButton } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import {
  ContainerIcon,
  DeviceDesktopIcon,
  PlayIcon,
  PlugIcon,
  ServerIcon,
  SquareIcon,
  StopIcon,
  SyncIcon,
  TerminalIcon,
} from "@/components/icons";
import { TableLayout } from "@/components/layouts/layouts";
import { LoadingState } from "@/components/loading-state";
import type { RowAction } from "@/components/row-actions";
import { SearchBox } from "@/components/search-box";
import { StatusBadge } from "@/components/status";
import { useConfirm } from "@/components/surface/surface-hooks";
import { Table, type TableColumn } from "@/components/table";
import { ViewTabs } from "@/components/view-tabs";
import { useIsMobile } from "@/hooks/use-mobile";
import { useAppJobs } from "@/jobs";
import { usePermissions } from "@/hooks/use-permissions";
import { shareAllows } from "@/hosts/editor/host-permissions";
import {
  consoleTabType,
  errorText,
  getGuests,
  runPower,
  type ConsoleKind,
  type GuestRow,
  type PowerAction,
} from "./api";
import type { ConsoleTabData } from "./ConsoleTab";
import { askPower } from "./ask-power";
import { importGuests } from "./import";

type Scope = "node" | "cluster";
/** Someone with one host for the whole cluster picks this once. */
const scopeKey = (hostId: number) => `proxmox.guests.scope.${hostId}`;

/** The guests of a Proxmox host: state, linked host, power and consoles. */
export function GuestsTab({ host, isVisible, shell }: TabProps) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const mobile = useIsMobile();
  const mayImport = usePermissions().has("hosts.create");
  const { hosts } = useHosts();
  const hostId = Number(host?.id);
  // Consoles and power need edit access on a shared host.
  const mayChange = !!host && shareAllows(host, "edit");
  const [guests, setGuests] = useState<GuestRow[] | null>(null);
  const [node, setNode] = useState<string | null>(null);
  const [scope, setScope] = useState<Scope>(() =>
    localStorage.getItem(scopeKey(hostId)) === "cluster" ? "cluster" : "node",
  );
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const answer = await getGuests(hostId);
      setGuests(answer.items);
      setNode(answer.node);
      setError("");
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setLoading(false);
    }
  }, [hostId]);

  const jobs = useAppJobs().filter(
    (job) =>
      (job.kind === "proxmox-power" && job.hostIds.includes(hostId)) ||
      job.kind === "host-source",
  );
  const running = jobs.filter((job) => job.state === "running");
  const working = new Set(running.map((job) => job.link?.data?.vmid));
  // A finished start, stop or import changes what the table shows.
  const finished = jobs.length - running.length;
  useEffect(() => {
    if (isVisible) void load();
  }, [load, isVisible, finished]);

  const power = async (guest: GuestRow, action: PowerAction) => {
    if (!(await askPower(confirm, t, guest, action))) return;
    try {
      await runPower(hostId, guest.vmid, action);
    } catch (failure) {
      toast.error(errorText(failure));
    }
  };
  const openConsole = (guest: GuestRow, kind: ConsoleKind) => {
    const data: ConsoleTabData = {
      hostId,
      vmid: guest.vmid,
      name: guest.name,
      kind,
    };
    shell.openTab(host ?? null, consoleTabType(kind), {
      label: guest.name,
      data: { ...data },
      forceNewTab: true,
    });
  };
  const mainConsole = (guest: GuestRow): ConsoleKind =>
    guest.type === "lxc" ? "shell" : "screen";
  const linkedHost = (guest: GuestRow): PluginHostRecord | undefined =>
    guest.hostId === null
      ? undefined
      : hosts.find((entry) => Number(entry.id) === guest.hostId);

  const actionsFor = (guest: GuestRow): RowAction[] => {
    const on = guest.status === "running";
    const busy = working.has(guest.vmid);
    const linked = linkedHost(guest);
    const openHost: RowAction[] = linked
      ? [
          {
            id: "host",
            label: t("actions.openHost"),
            icon: <ServerIcon />,
            onSelect: () => shell.openTab(linked, "host-overview"),
          },
        ]
      : [];
    if (!mayChange) return openHost;
    return [
      {
        id: "console",
        label: t("actions.console"),
        icon: guest.type === "lxc" ? <TerminalIcon /> : <DeviceDesktopIcon />,
        disabled: !on,
        onSelect: () => openConsole(guest, mainConsole(guest)),
      },
      ...(guest.type === "qemu"
        ? [
            {
              id: "serial",
              label: t("actions.serial"),
              icon: <PlugIcon />,
              disabled: !on,
              onSelect: () => openConsole(guest, "serial"),
            },
          ]
        : []),
      ...openHost,
      on
        ? {
            id: "shutdown",
            label: t("actions.shutdown"),
            icon: <SquareIcon />,
            separator: true,
            disabled: busy,
            onSelect: () => void power(guest, "shutdown"),
          }
        : {
            id: "start",
            label: t("actions.start"),
            icon: <PlayIcon />,
            separator: true,
            disabled: busy,
            onSelect: () => void power(guest, "start"),
          },
      {
        id: "reboot",
        label: t("actions.reboot"),
        icon: <SyncIcon />,
        disabled: busy || !on,
        onSelect: () => void power(guest, "reboot"),
      },
      {
        id: "stop",
        label: t("actions.stop"),
        icon: <StopIcon />,
        danger: true,
        disabled: busy || guest.status === "stopped",
        onSelect: () => void power(guest, "stop"),
      },
    ];
  };

  const stateText = (guest: GuestRow) =>
    working.has(guest.vmid)
      ? t("state.working")
      : t(`state.${guest.status}`, { defaultValue: guest.status });
  const typeText = (guest: GuestRow) => t(`type.${guest.type}`);
  const columns: TableColumn<GuestRow>[] = [
    {
      id: "name",
      header: t("columns.name"),
      width: 180,
      sortValue: (guest) => guest.name,
      cell: (guest) => (
        <span className="flex min-w-0 items-center gap-2">
          {guest.type === "lxc" ? (
            <ContainerIcon className="size-icon shrink-0" />
          ) : (
            <DeviceDesktopIcon className="size-icon shrink-0" />
          )}
          <span className="truncate">{guest.name}</span>
        </span>
      ),
    },
    {
      id: "id",
      header: t("columns.id"),
      width: 64,
      mono: true,
      dim: true,
      sortValue: (guest) => guest.vmid,
      cell: (guest) => guest.vmid,
    },
    {
      id: "type",
      header: t("columns.type"),
      width: 100,
      sortValue: typeText,
      cell: typeText,
    },
    {
      id: "state",
      header: t("columns.state"),
      width: 110,
      minWidth: 110,
      sortValue: (guest) => guest.status,
      cell: (guest) => (
        <StatusBadge
          state={guest.status}
          tone={working.has(guest.vmid) ? "info" : undefined}
        >
          {stateText(guest)}
        </StatusBadge>
      ),
    },
    {
      id: "node",
      header: t("columns.node"),
      width: 90,
      dim: true,
      sortValue: (guest) => guest.node,
      cell: (guest) => guest.node,
    },
    {
      id: "host",
      header: t("columns.host"),
      width: 110,
      sortValue: (guest) => guest.hostName ?? "",
      cell: (guest) => <span className="truncate">{guest.hostName ?? ""}</span>,
    },
    {
      id: "actions",
      header: "",
      width: 72,
      minWidth: 72,
      cell: (guest) => {
        const on = guest.status === "running";
        const shown = actionsFor(guest).filter(
          (action) =>
            action.id === "console" ||
            action.id === (on ? "shutdown" : "start"),
        );
        return (
          <span className="flex items-center justify-end">
            {shown.map((action) => (
              <IconButton
                key={action.id}
                label={String(action.label)}
                disabled={action.disabled}
                onClick={(event) => {
                  event.stopPropagation();
                  action.onSelect?.();
                }}
              >
                {action.icon}
              </IconButton>
            ))}
          </span>
        );
      },
    },
  ];

  const needle = search.trim().toLowerCase();
  // Only a cluster has guests on another node.
  const inCluster =
    node !== null && (guests ?? []).some((guest) => guest.node !== node);
  const shownNode = inCluster && scope === "node" ? node : null;
  const rows = useMemo(
    () =>
      (guests ?? []).filter(
        (guest) =>
          (!shownNode || guest.node === shownNode) &&
          (!needle ||
            [guest.name, String(guest.vmid), guest.node, guest.hostName].some(
              (value) => value?.toLowerCase().includes(needle),
            )),
      ),
    [guests, needle, shownNode],
  );

  return (
    <TableLayout
      actions={
        mayImport && (
          <AddButton
            variant="primary"
            label={t("import.action")}
            onClick={() => importGuests(shell.openSingletonTab, hostId)}
          />
        )
      }
      end={
        <>
          {inCluster && (
            <ViewTabs
              label={t("scope.label")}
              value={scope}
              onChange={(next) => {
                localStorage.setItem(scopeKey(hostId), next);
                setScope(next);
              }}
              tabs={[
                { id: "node", label: t("scope.node") },
                { id: "cluster", label: t("scope.cluster") },
              ]}
            />
          )}
          <SearchBox
            value={search}
            onChange={setSearch}
            placeholder={t("searchGuests")}
          />
          <IconButton
            label={t("refresh")}
            busy={loading}
            onClick={() => void load()}
          >
            <SyncIcon />
          </IconButton>
        </>
      }
    >
      <Table
        columns={
          mobile
            ? columns.filter(({ id }) => id === "name" || id === "state")
            : columns
        }
        rows={error ? [] : rows}
        rowKey={(guest) => `${guest.type}:${guest.vmid}`}
        label={t("guests.title")}
        rowActions={actionsFor}
        onRowOpen={(guest) => {
          if (guest.status === "running")
            openConsole(guest, mainConsole(guest));
        }}
        state={
          error ? (
            <EmptyState
              icon={ServerIcon}
              title={t("loadFailed")}
              hint={error}
              action={<Button onClick={() => void load()}>{t("retry")}</Button>}
            />
          ) : guests === null ? (
            <LoadingState />
          ) : (
            <EmptyState
              icon={ServerIcon}
              title={t(guests.length ? "noMatch" : "noGuests")}
            />
          )
        }
      />
    </TableLayout>
  );
}
