import { menuItemClass } from "@/components/menu-styles";
import { cn } from "@/lib/utils";
import type { TranslateFn as TFunction } from "@/app-api";
import { Button } from "@/components/button";
import { Input } from "@/components/input";
import { Select } from "@/components/select";
import {
  FileIcon,
  FileDirectoryIcon as Folder,
  SyncIcon as RefreshCw,
  ServerIcon as Server,
} from "@/components/icons";
import { Pane, ToolRow } from "@/components/pane";
import { Spinner } from "@/components/spinner";
import { useCallback, type MouseEvent } from "react";
import {
  browseSSHDirectory,
  ensureSSHSessionForHost,
  type HostConnectionState,
} from "./api/ssh-file-operations-api";
import { formatFileSize } from "./file-manager-utils";
import { hostStartPath } from "./host-settings";
import type { SSHHost } from "./host-types";
import { joinRemotePath, normalizeRemoteDir } from "./sftp-transfer-utils";

type EntryType = "file" | "directory" | "link" | "other";
export type PaneId = "source" | "dest";

export interface BrowserEntry {
  name: string;
  path: string;
  type: EntryType;
  size?: number;
  modified?: string;
  modifiedTimestamp?: number;
  permissions?: string;
  owner?: string;
  group?: string;
}

export interface RemotePaneState {
  hostId: string;
  sessionId: string | null;
  connectionState: HostConnectionState;
  error: string | null;
  path: string;
  entries: BrowserEntry[];
  selectedPaths: Set<string>;
  loading: boolean;
}

export interface ContextMenuState {
  x: number;
  y: number;
  paneId: PaneId;
  entry?: BrowserEntry;
}

export interface NameDialogState {
  kind: "rename" | "mkdir";
  paneId: PaneId;
  entry?: BrowserEntry;
  value: string;
}

export interface PermissionsTarget {
  paneId: PaneId;
  entry: BrowserEntry;
}

export const defaultRemotePane = (): RemotePaneState => ({
  hostId: "",
  sessionId: null,
  connectionState: "disconnected",
  error: null,
  path: "/",
  entries: [],
  selectedPaths: new Set(),
  loading: false,
});

function formatModified(entry: BrowserEntry): string {
  if (entry.modifiedTimestamp !== undefined) {
    const date = new Date(entry.modifiedTimestamp * 1000);
    if (!Number.isNaN(date.getTime())) {
      const pad = (part: number) => String(part).padStart(2, "0");
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
    }
  }
  if (entry.modified) {
    const date = new Date(entry.modified);
    if (!Number.isNaN(date.getTime())) {
      const pad = (part: number) => String(part).padStart(2, "0");
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
    }
  }
  return "-";
}

function parentRemotePath(remotePath: string): string {
  const normalized = normalizeRemoteDir(remotePath);
  if (normalized === "/") return "/";
  const index = normalized.lastIndexOf("/");
  return index <= 0 ? "/" : normalized.slice(0, index);
}

function connectionLabel(state: HostConnectionState, t: TFunction): string {
  switch (state) {
    case "ready":
      return t("transfer.hostReady");
    case "connecting":
      return t("transfer.hostConnecting");
    case "auth_required":
      return t("transfer.hostAuthRequired");
    case "error":
      return t("transfer.hostConnectionFailed");
    default:
      return t("transfer.hostDisconnected");
  }
}

function FileRow({
  entry,
  selected,
  onToggle,
  onOpen,
  draggable = false,
  onDragStart,
  onDragEnd,
  onDropPayload,
  acceptsDrop,
  onContextMenu,
  t,
}: {
  entry: BrowserEntry;
  selected: boolean;
  onToggle: () => void;
  onOpen?: () => void;
  draggable?: boolean;
  onDragStart?: () => void;
  onDragEnd?: () => void;
  onDropPayload?: () => void;
  acceptsDrop?: boolean;
  onContextMenu?: (
    event: MouseEvent<HTMLDivElement>,
    entry: BrowserEntry,
  ) => void;
  t: TFunction;
}) {
  const Icon = entry.type === "directory" ? Folder : FileIcon;
  const canDrop = entry.type === "directory" && !!onDropPayload && acceptsDrop;
  return (
    <div
      className={`grid grid-cols-[minmax(0,2fr)_1fr_1fr] items-center text-small ${
        selected ? "text-link font-strong" : "text-fg"
      }`}
      draggable={draggable}
      onDragStart={(event) => {
        if (!draggable || !onDragStart) return;
        event.dataTransfer.effectAllowed = "copyMove";
        event.dataTransfer.setData("text/plain", entry.path);
        onDragStart();
      }}
      onDragEnd={onDragEnd}
      onDragOver={(event) => {
        if (!canDrop) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      }}
      onDrop={(event) => {
        if (!canDrop) return;
        event.preventDefault();
        event.stopPropagation();
        onDropPayload();
      }}
      onContextMenu={(event) => onContextMenu?.(event, entry)}
    >
      <button
        type="button"
        className="flex min-w-0 items-center gap-2 px-3 py-2 text-left"
        onClick={onToggle}
        onDoubleClick={entry.type === "directory" ? onOpen : undefined}
      >
        <Icon
          className={`size-icon shrink-0 ${
            entry.type === "directory" ? "text-accent" : "text-fg-dim"
          }`}
        />
        <span className="truncate font-strong" title={entry.path}>
          {entry.name}
        </span>
      </button>
      <div
        className="px-3 py-2 text-small tabular-nums text-fg-dim"
        title={entry.modified || undefined}
      >
        {formatModified(entry)}
      </div>
      <div className="flex items-center justify-end gap-2 px-3 py-2 text-small text-fg-dim">
        {entry.type === "directory" && onOpen ? (
          <button
            type="button"
            className="font-strong hover:text-link"
            onClick={onOpen}
          >
            {t("sftpTransfer.open")}
          </button>
        ) : (
          <span>{formatFileSize(entry.size)}</span>
        )}
      </div>
    </div>
  );
}

export function ContextMenuButton({
  children,
  disabled,
  onClick,
}: {
  children: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      role="menuitem"
      className={cn(
        menuItemClass,
        "w-full text-left hover:bg-hover disabled:pointer-events-none disabled:text-fg-dim",
      )}
      onClick={(event) => {
        event.stopPropagation();
        if (!disabled) onClick();
      }}
    >
      {children}
    </button>
  );
}

export function RemotePane({
  title,
  hosts,
  pane,
  setPane,
  dragActive,
  onDragStart,
  onDragEnd,
  onDropPayload,
  onPaneContextMenu,
  onEntryContextMenu,
  t,
}: {
  title: string;
  hosts: SSHHost[];
  pane: RemotePaneState;
  setPane: (updater: (pane: RemotePaneState) => RemotePaneState) => void;
  dragActive: boolean;
  onDragStart: (paths: string[], pane: RemotePaneState) => void;
  onDragEnd: () => void;
  onDropPayload?: (destinationPath: string) => void;
  onPaneContextMenu: (event: MouseEvent<HTMLDivElement>) => void;
  onEntryContextMenu: (
    event: MouseEvent<HTMLDivElement>,
    entry: BrowserEntry,
  ) => void;
  t: TFunction;
}) {
  const selectedHost = hosts.find((host) => String(host.id) === pane.hostId);
  const acceptsDrop = dragActive && !!pane.sessionId && !!onDropPayload;

  const loadRemotePath = useCallback(
    async (sessionId: string, nextPath: string) => {
      setPane((current) => ({ ...current, loading: true, error: null }));
      const result = await browseSSHDirectory(sessionId, nextPath);
      if (result.status !== "ok") {
        setPane((current) => ({
          ...current,
          entries: [],
          loading: false,
          error: t("sftpTransfer.failedToListFiles"),
        }));
        return;
      }
      const base = normalizeRemoteDir(result.path || nextPath);
      setPane((current) => ({
        ...current,
        path: base,
        entries: (result.files as BrowserEntry[])
          .filter((entry) => entry.name !== "." && entry.name !== "..")
          .map((entry) => ({
            name: entry.name,
            type: entry.type,
            path: joinRemotePath(base, entry.name),
            size: entry.size,
            modified: entry.modified,
            modifiedTimestamp: entry.modifiedTimestamp,
          }))
          .sort((a, b) => {
            if (a.type === "directory" && b.type !== "directory") return -1;
            if (a.type !== "directory" && b.type === "directory") return 1;
            return a.name.localeCompare(b.name);
          }),
        selectedPaths: new Set(),
        loading: false,
      }));
    },
    [setPane, t],
  );

  const connect = useCallback(
    async (host: SSHHost) => {
      setPane((current) => ({
        ...current,
        hostId: String(host.id),
        sessionId: null,
        connectionState: "connecting",
        error: null,
        entries: [],
        selectedPaths: new Set(),
      }));
      const result = await ensureSSHSessionForHost(host);
      if (result.state !== "ready" || !result.sessionId) {
        setPane((current) => ({
          ...current,
          connectionState: result.state,
          error: result.error || null,
          sessionId: result.sessionId || null,
        }));
        return;
      }
      setPane((current) => ({
        ...current,
        connectionState: "ready",
        sessionId: result.sessionId || String(host.id),
        path: hostStartPath(host) || ".",
      }));
      await loadRemotePath(
        result.sessionId || String(host.id),
        hostStartPath(host) || ".",
      );
    },
    [loadRemotePath, setPane],
  );

  const toggle = (entryPath: string) => {
    setPane((current) => {
      const next = new Set(current.selectedPaths);
      if (next.has(entryPath)) next.delete(entryPath);
      else next.add(entryPath);
      return { ...current, selectedPaths: next };
    });
  };

  const getDragPaths = (entryPath: string): string[] => {
    if (pane.selectedPaths.has(entryPath) && pane.selectedPaths.size > 0) {
      return [...pane.selectedPaths];
    }
    setPane((current) => ({
      ...current,
      selectedPaths: new Set([entryPath]),
    }));
    return [entryPath];
  };

  return (
    <section
      className={`flex min-h-0 flex-1 flex-col ${
        acceptsDrop ? "text-link" : ""
      }`}
      onDragOver={(event) => {
        if (!acceptsDrop) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      }}
      onDrop={(event) => {
        if (!acceptsDrop) return;
        event.preventDefault();
        onDropPayload?.(pane.path);
      }}
    >
      <ToolRow className="justify-between">
        <div className="flex min-w-0 items-center gap-2">
          <Server className="size-4 text-accent" />
          <span className="truncate text-small font-strong">{title}</span>
        </div>
        <Button
          variant="ghost"
          size="icon"

          title={t("fileManager.refresh")}
          aria-label={t("fileManager.refresh")}
          disabled={!pane.sessionId || pane.loading}
          onClick={() =>
            pane.sessionId && void loadRemotePath(pane.sessionId, pane.path)
          }
        >
          {pane.loading ? <Spinner /> : <RefreshCw className="size-icon" />}
        </Button>
      </ToolRow>

      <Pane edge="top" className="grid gap-2 px-3 py-2">
        <Select
          value={pane.hostId}
          onChange={(event) => {
            const host = hosts.find(
              (item) => String(item.id) === event.target.value,
            );
            if (host) void connect(host);
          }}
          className="w-full"
        >
          <option value="" disabled>
            {t("sftpTransfer.selectHost")}
          </option>
          {hosts.map((host) => (
            <option key={host.id} value={String(host.id)}>
              {host.name || host.ip}
            </option>
          ))}
        </Select>
        <div className="flex items-center gap-2">
          <Input
            aria-label={t("fileManager.path")}
            value={pane.path}
            onChange={(event) =>
              setPane((current) => ({ ...current, path: event.target.value }))
            }
            onKeyDown={(event) => {
              if (event.key === "Enter" && pane.sessionId) {
                void loadRemotePath(pane.sessionId, pane.path);
              }
            }}
            disabled={!pane.sessionId}
            className="h-control font-mono text-small"
          />
          <Button
            variant="outline"
            className="h-control px-2 text-small"
            disabled={!pane.sessionId || pane.path === "/"}
            onClick={() =>
              pane.sessionId &&
              void loadRemotePath(pane.sessionId, parentRemotePath(pane.path))
            }
          >
            {t("sftpTransfer.up")}
          </Button>
        </div>
        <div
          className={`text-small font-strong ${
            pane.connectionState === "ready"
              ? "text-success"
              : pane.connectionState === "error"
                ? "text-error"
                : "text-fg-dim"
          }`}
        >
          {selectedHost
            ? connectionLabel(pane.connectionState, t)
            : t("sftpTransfer.noHostSelected")}
          {pane.error ? `: ${pane.error}` : ""}
        </div>
      </Pane>

      <div
        className="min-h-0 flex-1 overflow-y-auto"
        onContextMenu={onPaneContextMenu}
      >
        <div className="grid grid-cols-[minmax(0,2fr)_1fr_1fr] px-3 py-1 text-small font-strong text-fg-dim">
          <span>{t("sftpTransfer.name")}</span>
          <span>{t("sftpTransfer.modified")}</span>
          <span className="text-right">{t("sftpTransfer.size")}</span>
        </div>
        {pane.entries.length === 0 && !pane.loading ? (
          <div className="p-3 text-small text-fg-dim">
            {t("sftpTransfer.noFiles")}
          </div>
        ) : (
          pane.entries.map((entry) => (
            <FileRow
              key={entry.path}
              entry={entry}
              selected={pane.selectedPaths.has(entry.path)}
              onToggle={() => toggle(entry.path)}
              draggable
              onDragStart={() => onDragStart(getDragPaths(entry.path), pane)}
              onDragEnd={onDragEnd}
              acceptsDrop={acceptsDrop}
              onDropPayload={
                entry.type === "directory"
                  ? () => onDropPayload?.(entry.path)
                  : undefined
              }
              onOpen={
                entry.type === "directory" && pane.sessionId
                  ? () => void loadRemotePath(pane.sessionId!, entry.path)
                  : undefined
              }
              onContextMenu={onEntryContextMenu}
              t={t}
            />
          ))
        )}
      </div>
    </section>
  );
}
