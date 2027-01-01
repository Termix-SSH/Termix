import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AfterUpdateView } from "@/api/plugins-after-update-api";
import { Button } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import {
  BookIcon,
  DownloadIcon,
  GearIcon,
  PlayIcon,
  PlugIcon,
  SyncIcon,
  TrashIcon,
  UndoIcon,
  UploadIcon,
  XIcon,
} from "@/components/icons";
import { TableLayout } from "@/components/layouts/layouts";
import { LoadingState } from "@/components/loading-state";
import type { RowAction } from "@/components/row-actions";
import { SearchBox } from "@/components/search-box";
import { StatusBadge } from "@/components/status";
import { Switch } from "@/components/switch";
import { Table, type TableColumn } from "@/components/table";
import { useIsCompact } from "@/hooks/use-media-query";
import { useIsMobile } from "@/hooks/use-mobile";
import { hasSettingsPage } from "@/settings/settings-fields-util";
import { openPluginSettings } from "./open-plugins";
import {
  PluginMemoryCell,
  PluginMemoryLow,
  PluginMemoryTotal,
} from "./PluginMemory";
import { usePluginMemory } from "./plugin-memory";
import { PluginName, PluginSource, RowButton, StatusCell } from "./plugin-list";
import {
  matchesQuery,
  safeExternalUrl,
  type PluginEntry,
} from "./plugin-model";
import { usePluginStatusLabel } from "./use-plugin-status-label";
import type { PluginsManager } from "./use-plugins-manager";

/** The columns of a narrow window; the row menu has the rest. */
const KEEP = new Set(["name", "status", "on"]);

/** What is installed: one row each, with its switch and what it needs from you. */
export function InstalledSection({
  views,
  tools,
  notices,
  afterUpdate,
  plugins,
  manager,
  onOpen,
  onBrowse,
}: {
  views: React.ReactNode;
  /** Refresh and docs, at the end of every view's action row. */
  tools: React.ReactNode;
  notices: React.ReactNode;
  afterUpdate: AfterUpdateView | null;
  plugins: PluginEntry[];
  manager: PluginsManager;
  onOpen: (id: string) => void;
  onBrowse: () => void;
}) {
  const { t } = useTranslation();
  const mobile = useIsMobile();
  const compact = useIsCompact();
  const statusLabel = usePluginStatusLabel();
  const [query, setQuery] = useState("");
  const [onlyUpdates, setOnlyUpdates] = useState(false);
  const memory = usePluginMemory(!manager.managedByServer);
  const locked = manager.managedByServer;

  const pending = plugins.filter((p) => p.updateAvailable && !p.pinnedVersion);
  // The last update done turns the filter off, or the list would look empty.
  const filtered = onlyUpdates && pending.length > 0;
  const rows = useMemo(
    () =>
      plugins
        .filter(
          (p) =>
            matchesQuery(p, query) &&
            (!filtered || (p.updateAvailable && !p.pinnedVersion)),
        )
        .sort((a, b) => a.name.localeCompare(b.name)),
    [plugins, query, filtered],
  );

  const busy = (plugin: PluginEntry) =>
    manager.busy.has(plugin.id) || manager.busy.has("*");
  const failed = (plugin: PluginEntry) =>
    plugin.status === "failed" || plugin.status === "blocked";
  const canUpdate = (plugin: PluginEntry) =>
    plugin.updateAvailable && !plugin.pinnedVersion;
  const updateLabel = (plugin: PluginEntry) =>
    plugin.addedCapabilities.length > 0
      ? t("plugins.manager.reviewUpdate")
      : t("plugins.manager.updateTo", { version: plugin.latestVersion });
  const canSwitch = (plugin: PluginEntry) =>
    !!plugin.adoption &&
    (plugin.adoption.active || plugin.adoption.version !== null);
  const switchLabel = (plugin: PluginEntry) =>
    plugin.adoption?.active
      ? t("plugins.manager.unmaintained.switchBack")
      : t("plugins.manager.unmaintained.switch");
  const maintainer = (plugin: PluginEntry) =>
    plugin.adoption
      ? t("plugins.manager.unmaintained.newMaintainer", {
          developer: plugin.adoption.developer,
        })
      : undefined;

  const recoveryBadge = (plugin: PluginEntry) => {
    // Back or left off shows in its status already.
    const entry = afterUpdate?.plugins.find(
      (old) =>
        old.id === plugin.id &&
        (old.status === "failed" || old.status === "waiting"),
    );
    return (
      entry && (
        <StatusBadge tone={entry.status === "failed" ? "bad" : "idle"}>
          {t(`plugins.manager.recoveryBadge.${entry.status}`)}
        </StatusBadge>
      )
    );
  };

  const actionsFor = (plugin: PluginEntry): RowAction[] => {
    const off = busy(plugin) || locked;
    const actions: RowAction[] = [];
    if (canUpdate(plugin))
      actions.push({
        id: "update",
        label: updateLabel(plugin),
        icon: <DownloadIcon />,
        disabled: off,
        onSelect: () => void manager.requestUpdate(plugin),
      });
    if (failed(plugin))
      actions.push({
        id: "restart",
        label: t("plugins.manager.restart"),
        icon: <UndoIcon />,
        disabled: off,
        onSelect: () => void manager.retry(plugin),
      });
    if (canSwitch(plugin))
      actions.push({
        id: "switch",
        label: switchLabel(plugin),
        icon: <SyncIcon />,
        disabled: off,
        onSelect: () => manager.requestSwitch(plugin),
      });
    actions.push({
      id: "toggle",
      label: plugin.enabled
        ? t("plugins.manager.disable")
        : t("plugins.manager.enable"),
      icon: plugin.enabled ? <XIcon /> : <PlayIcon />,
      disabled: busy(plugin) || plugin.managedByServer,
      onSelect: () => void manager.toggle(plugin),
    });
    if (
      hasSettingsPage(
        {
          enabled: plugin.enabled,
          state: plugin.status === "running" ? "active" : "stopped",
          contributes: plugin.contributes,
        },
        true,
      )
    )
      actions.push({
        id: "settings",
        label: t("plugins.manager.openSettings"),
        icon: <GearIcon />,
        onSelect: () => openPluginSettings(plugin.id),
      });
    const docs = safeExternalUrl(plugin.docs);
    if (docs)
      actions.push({
        id: "docs",
        label: t("plugins.manager.documentation"),
        icon: <BookIcon />,
        onSelect: () => window.open(docs, "_blank", "noopener,noreferrer"),
      });
    actions.push({
      id: "uninstall",
      label: t("plugins.manager.uninstall"),
      icon: <TrashIcon />,
      danger: true,
      separator: true,
      disabled: off,
      onSelect: () => void manager.uninstall(plugin),
    });
    return actions;
  };

  const columns: TableColumn<PluginEntry>[] = [
    {
      id: "name",
      header: t("plugins.manager.table.name"),
      fill: true,
      minWidth: 200,
      sortValue: (p) => p.name.toLocaleLowerCase(),
      title: (p) => p.description || p.name,
      cell: (p) => (
        <PluginName
          plugin={p}
          muted={p.status !== "running"}
          details={[
            `v${p.version}`,
            statusLabel(p),
            canUpdate(p) ? updateLabel(p) : maintainer(p),
          ]
            .filter(Boolean)
            .join(" | ")}
        >
          <PluginSource plugin={p} />
          {recoveryBadge(p)}
          {!mobile && p.adoption && (
            <span className="min-w-0 truncate text-small text-fg-dim">
              {maintainer(p)}
            </span>
          )}
        </PluginName>
      ),
    },
    {
      id: "author",
      header: t("plugins.manager.table.author"),
      width: 120,
      dim: true,
      sortValue: (p) => p.author,
      cell: (p) => p.author || "-",
    },
    {
      id: "version",
      header: t("plugins.manager.table.version"),
      width: 96,
      dim: true,
      cell: (p) => p.version ?? "-",
    },
    {
      id: "status",
      header: t("plugins.manager.table.status"),
      width: 172,
      sortValue: (p) => statusLabel(p),
      cell: (p) => <StatusCell plugin={p} />,
    },
    ...(memory
      ? [
          {
            id: "memory",
            header: t("plugins.manager.table.memory"),
            width: 100,
            align: "end" as const,
            sortValue: (p: PluginEntry) =>
              memory.plugins.find((entry) => entry.pluginId === p.id)?.rssMb,
            cell: (p: PluginEntry) => (
              <PluginMemoryCell report={memory} pluginId={p.id} />
            ),
          },
        ]
      : []),
    {
      id: "on",
      header: t("plugins.manager.table.on"),
      width: 64,
      cell: (p) => (
        <span
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <Switch
            aria-label={p.name}
            checked={p.enabled}
            disabled={busy(p) || p.managedByServer}
            onCheckedChange={() => void manager.toggle(p)}
          />
        </span>
      ),
    },
    {
      id: "action",
      header: "",
      width: 132,
      align: "end",
      cell: (p) =>
        canUpdate(p) ? (
          <RowButton
            disabled={busy(p) || locked}
            onClick={() => void manager.requestUpdate(p)}
          >
            {updateLabel(p)}
          </RowButton>
        ) : failed(p) ? (
          <RowButton
            disabled={busy(p) || locked}
            onClick={() => void manager.retry(p)}
          >
            {t("plugins.manager.restart")}
          </RowButton>
        ) : canSwitch(p) ? (
          <RowButton
            disabled={busy(p) || locked}
            onClick={() => manager.requestSwitch(p)}
          >
            {switchLabel(p)}
          </RowButton>
        ) : null,
    },
  ];

  return (
    <TableLayout
      actions={
        <>
          {views}
          {pending.length > 0 && (
            <>
              <Button
                aria-pressed={filtered}
                onClick={() => setOnlyUpdates(!filtered)}
              >
                {t("plugins.manager.updatesCount", { count: pending.length })}
              </Button>
              <Button
                disabled={manager.busy.size > 0 || locked}
                onClick={() => void manager.updateAll()}
              >
                {t("plugins.manager.updateAll")}
              </Button>
            </>
          )}
          {manager.developerMode && !manager.signedOnly && (
            <UploadButton manager={manager} />
          )}
        </>
      }
      end={
        <>
          <PluginMemoryTotal report={memory} />
          <SearchBox value={query} onChange={setQuery} />
          {tools}
        </>
      }
    >
      {notices}
      <PluginMemoryLow report={memory} />
      <Table
        columns={
          mobile
            ? columns.slice(0, 1)
            : compact
              ? columns.filter((column) => KEEP.has(column.id))
              : columns
        }
        rows={rows}
        rowKey={(p) => p.id}
        label={t("nav.plugins")}
        tall={mobile}
        openOnClick
        onRowOpen={(p) => onOpen(p.id)}
        rowActions={actionsFor}
        state={
          manager.loading ? (
            <LoadingState />
          ) : manager.loadFailed && plugins.length === 0 ? null : (
            <EmptyState
              icon={PlugIcon}
              title={
                plugins.length === 0
                  ? t("plugins.manager.noneInstalled")
                  : t("plugins.manager.nothingMatches")
              }
              action={
                plugins.length === 0 && (
                  <Button onClick={onBrowse}>
                    {t("plugins.manager.browsePlugins")}
                  </Button>
                )
              }
            />
          )
        }
      />
    </TableLayout>
  );
}

function UploadButton({ manager }: { manager: PluginsManager }) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept=".tmxplug,.sig"
        multiple
        className="hidden"
        onChange={(e) => {
          // A release's .sig can be picked with it, so it installs as official.
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          const file = files.find((f) => f.name.endsWith(".tmxplug"));
          const signature = files.find((f) => f.name.endsWith(".sig"));
          if (file) void manager.requestUpload(file, signature);
        }}
      />
      <Button
        disabled={manager.busy.size > 0 || manager.managedByServer}
        onClick={() => input.current?.click()}
      >
        <UploadIcon />
        {t("plugins.manager.developer.installFromFile")}
      </Button>
    </>
  );
}
