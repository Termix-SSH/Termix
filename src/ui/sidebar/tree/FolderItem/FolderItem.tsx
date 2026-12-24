import { useEndSide } from "@/i18n/direction";

import { folderColor } from "@/theme/tag-colors";
import { rem } from "@/lib/rem";
import { type Host, type HostFolder, type TabType } from "@/types/ui-types";
import {
  type HostDensity,
  type HostClickBehavior,
  type HostTrayTrigger,
} from "@/types/host-sidebar-preferences";
import { FolderIconEl } from "@/components/folder-style";
import { useServerStatus } from "@/lib/server-status";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/tooltip";
import { useTranslation } from "@/app-api";
import { useState } from "react";
import {
  CheckIcon,
  ChevronRightIcon,
  FilterIcon,
  GrabberIcon,
  LockIcon,
} from "@/components/icons";
import { HostItem } from "../HostItem/HostItem";
import { statusCheckEnabled } from "@/sidebar/tree/HostItem/host-row-format";
import { isFolder, folderHasMatch, collectAllHosts } from "../visible-rows";
import { RowMoveMenu } from "../RowMoveMenu";
import { FolderActions } from "./FolderActions";

import {
  authOverrideProtocols,
  canOverrideHostAuth,
} from "@/hosts/editor/host-permissions";
import { lazyPart } from "@/lib/lazy-part";
import { kit } from "@/components/kit-looks";
import { folderHostCount } from "@/sidebar/tree/FolderItem/folder-host-count";

const FolderAuthOverrideModal = lazyPart(() =>
  import("@/sidebar/FolderAuthOverrideModal").then(
    (m) => m.FolderAuthOverrideModal,
  ),
);

export function FolderItem({
  folder,
  depth = 0,
  onOpenTab,
  onEditHost,
  onShareHost,
  onDeleteHost,
  onDuplicateHost,
  query = "",
  stripeMap,
  openFolders,
  onToggleFolder,
  selectionMode,
  selectedHostIds,
  onToggleSelect,
  onToggleSelectFolder,
  openMenuHostId,
  onMenuOpenChange,
  openTrayHostId,
  onTrayOpenChange,
  onManageFolder,
  onDeleteFolder,
  onOpenAllSessions,
  onShareFolder,
  onMoveHostsToFolder,
  onMoveFolderInto,
  draggedHostIds,
  onDragHostStart,
  onDragEnd,
  /** When true, only render the folder header (children come from the virtual list). */
  flat = false,
  stripeIndex: stripeIndexProp,
  density = "comfortable",
  trayTrigger = "hover",
  showTags = true,
  openOnDoubleClick = false,
  showFolderPaths = true,
  hostClickBehavior = "newTab",
  arrangeMode = false,
  isDragging = false,
  onReorderDrop,
  onFolderDragStart,
  onFolderDragEnd,
  isReorderHovered = false,
  reorderHoverEdge = null,
  onReorderHoverChange,
  tabIndex = 0,
  setSize,
  posInSet,
}: {
  folder: HostFolder;
  depth?: number;
  onOpenTab: (
    host: Host,
    type: TabType,
    options?: {
      data?: Record<string, unknown>;
      label?: string;
      forceNewTab?: boolean;
    },
  ) => void;
  onEditHost?: (host: Host) => void;
  onShareHost?: (host: Host) => void;
  onDeleteHost: (host: Host) => void;
  onDuplicateHost: (host: Host) => void;
  query?: string;
  stripeMap?: Map<Host | HostFolder, number>;
  openFolders: Set<string>;
  onToggleFolder: (name: string) => void;
  selectionMode: boolean;
  selectedHostIds: Set<string>;
  onToggleSelect: (id: string) => void;
  onToggleSelectFolder: (folder: HostFolder) => void;
  openMenuHostId: string | null;
  onMenuOpenChange: (hostId: string | null) => void;
  openTrayHostId: string | null;
  onTrayOpenChange: (hostId: string | null) => void;
  onManageFolder: (folder: HostFolder) => void;
  onDeleteFolder: (folder: HostFolder) => void;
  onOpenAllSessions: (folder: HostFolder) => void;
  onShareFolder?: (folder: HostFolder) => void;
  onMoveHostsToFolder: (hostIds: string[], targetPath: string) => void;
  onMoveFolderInto?: (targetPath: string) => void;
  draggedHostIds: string[] | null;
  onDragHostStart: (hostId: string) => void;
  onDragEnd: () => void;
  flat?: boolean;
  stripeIndex?: number;
  density?: HostDensity;
  trayTrigger?: HostTrayTrigger;
  showTags?: boolean;
  openOnDoubleClick?: boolean;
  /** When false, nested folders hide the parent-path breadcrumb before their name. */
  showFolderPaths?: boolean;
  hostClickBehavior?: HostClickBehavior;
  /** When true (rearranging unlocked), the header can be dragged and its
   * top/bottom edges become reorder drop zones. The middle still accepts
   * hosts dropped into the folder. */
  arrangeMode?: boolean;
  /** True while this folder is the one being dragged. */
  isDragging?: boolean;
  onReorderDrop?: (targetKey: string, position: "before" | "after") => void;
  onFolderDragStart?: (folderPath: string) => void;
  onFolderDragEnd?: () => void;
  /** Whether THIS folder header is the current reorder drop target -- see
   * HostItem's identical prop for why this is lifted rather than local. */
  isReorderHovered?: boolean;
  reorderHoverEdge?: "before" | "after" | null;
  onReorderHoverChange?: (edge: "before" | "after" | null) => void;
  tabIndex?: number;
  /** Where the row is among the rows beside it, for screen readers. */
  setSize?: number;
  posInSet?: number;
}) {
  const { t } = useTranslation();
  const endSide = useEndSide();
  const { getStatus } = useServerStatus();
  const total = folderHostCount(folder);
  const online = collectAllHosts(folder.children).filter(
    (h) => statusCheckEnabled(h) && getStatus(Number(h.id)) === "online",
  ).length;
  const [dragOver, setDragOver] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const reorderEdge = isReorderHovered ? reorderHoverEdge : null;

  if (query && !folderHasMatch(folder, query)) return null;

  const folderPath = folder.path ?? folder.name;
  const isOpen = query ? true : openFolders.has(folderPath);
  const stripeIndex = stripeIndexProp ?? stripeMap?.get(folder) ?? 0;
  const isSmart = folder.smartId !== undefined;
  // Synthetic group headers (group-by tag/status/etc.) are not real folders, so
  // they can't be edited, deleted, or used as drop targets.
  const isGroup = folderPath.startsWith("__group__:");
  // Groups and smart folders are views of hosts that live elsewhere.
  const virtual = isGroup || isSmart;
  // Nested folders show their parent path as a muted breadcrumb so depth stays
  // legible even when a folder is reached via search auto-expand rather than
  // by manually opening every ancestor.
  const pathSegments =
    virtual || !showFolderPaths ? [] : folderPath.split(" / ");
  const breadcrumb =
    pathSegments.length > 1 ? pathSegments.slice(0, -1).join(" / ") : null;
  const folderHosts = collectAllHosts(folder.children);
  const sharedHosts = virtual ? [] : folderHosts.filter((h) => h.isShared);
  const loginProtocols =
    sharedHosts.length > 0
      ? authOverrideProtocols().filter((protocol) =>
          sharedHosts.some((h) => canOverrideHostAuth(h, protocol)),
        )
      : [];
  // A folder whose hosts are all managed by a plugin is managed too.
  const managedBy =
    !isSmart && folderHosts.length > 0 && folderHosts.every((h) => h.lock)
      ? folderHosts[0].lock?.pluginName
      : null;
  const folderSelected =
    folderHosts.length > 0 &&
    folderHosts.every((h) => selectedHostIds.has(h.id));

  const canDragFolder = arrangeMode && !virtual;
  // Hosts land IN the folder; the header's own top/bottom edges reorder it
  // among its siblings.
  const acceptsHostDrop = !!draggedHostIds && !virtual;
  const acceptsFolderDrop = !!onMoveFolderInto && !virtual;

  return (
    <div
      className="relative"
      style={depth > 0 ? { paddingLeft: rem(depth * 12) } : undefined}
    >
      <div className="relative">
        <div
          role="treeitem"
          aria-label={[
            breadcrumb && `${breadcrumb} /`,
            folder.name,
            t("hosts.folderCount", { online, total }),
          ]
            .filter(Boolean)
            .join(" ")}
          aria-level={depth + 1}
          aria-setsize={setSize}
          aria-posinset={posInSet}
          aria-selected={selectionMode && !isGroup ? folderSelected : undefined}
          tabIndex={tabIndex}
          data-folder-path={virtual ? undefined : folderPath}
          aria-expanded={isOpen}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget) return;
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              if (e.key === " " && selectionMode && !isGroup)
                onToggleSelectFolder(folder);
              else if (!query) onToggleFolder(folderPath);
            }
          }}
          draggable={canDragFolder}
          onDragStart={(e) => {
            if (!canDragFolder) return;
            e.dataTransfer.effectAllowed = "move";
            onFolderDragStart?.(folderPath);
          }}
          onDragEnd={() => {
            setDragOver(false);
            onReorderHoverChange?.(null);
            onFolderDragEnd?.();
          }}
          // The drop zones live on the header, not on the wrapper around the
          // folder's whole subtree -- measuring the edges against the full
          // expanded subtree made the before/after split land hundreds of
          // pixels away from the header the user was actually pointing at.
          onDragOver={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const offset = e.clientY - rect.top;
            const band = Math.min(8, rect.height * 0.3);
            const wantsInto =
              (acceptsHostDrop || acceptsFolderDrop) &&
              offset > band &&
              offset < rect.height - band;

            if (wantsInto) {
              e.preventDefault();
              e.stopPropagation();
              onReorderHoverChange?.(null);
              setDragOver(true);
              return;
            }
            if (arrangeMode && onReorderDrop && !virtual) {
              e.preventDefault();
              e.stopPropagation();
              setDragOver(false);
              onReorderHoverChange?.(
                offset < rect.height / 2 ? "before" : "after",
              );
            }
          }}
          onDragLeave={(e) => {
            if (e.currentTarget === e.target) setDragOver(false);
          }}
          onDrop={(e) => {
            if (dragOver && acceptsFolderDrop) {
              e.preventDefault();
              e.stopPropagation();
              setDragOver(false);
              onMoveFolderInto?.(folderPath);
              return;
            }
            if (dragOver && acceptsHostDrop && draggedHostIds) {
              e.preventDefault();
              e.stopPropagation();
              setDragOver(false);
              onMoveHostsToFolder(draggedHostIds, folderPath);
              return;
            }
            if (arrangeMode && onReorderDrop && !virtual && reorderEdge) {
              e.preventDefault();
              e.stopPropagation();
              onReorderDrop(`folder:${folderPath}`, reorderEdge);
              onReorderHoverChange?.(null);
            }
          }}
          onClick={() => !query && onToggleFolder(folderPath)}
          className={`group/folder @container/frow flex h-row items-center gap-2 w-full ps-2 pe-2 text-start pointer-coarse:h-auto pointer-coarse:min-h-touch ${
            canDragFolder
              ? "cursor-grab active:cursor-grabbing"
              : "cursor-pointer"
          } ${kit.hover} ${
            isOpen || stripeIndex % 2 === 1 ? kit.groupFill : ""
          } ${dragOver ? `${kit.selected} ${kit.ringFocus}` : ""} ${isDragging ? "opacity-40" : ""}`}
        >
          {canDragFolder && (
            <GrabberIcon className="size-3 shrink-0 text-fg-dim group-hover/folder:text-fg-dim" />
          )}
          <ChevronRightIcon
            className={`size-icon shrink-0 text-fg-dim ${isOpen ? "rotate-90" : ""}`}
          />
          {selectionMode && !isGroup && folderHosts.length > 0 && (
            <div
              // The row says whether it is selected, and Space picks it.
              aria-hidden
              title={
                folderSelected
                  ? t("hosts.deselectFolder")
                  : t("hosts.selectFolder")
              }
              onClick={(e) => {
                e.stopPropagation();
                onToggleSelectFolder(folder);
              }}
              className={`size-icon flex items-center justify-center shrink-0 ${kit.lineBox} ${folderSelected ? `${kit.accentFill} ${kit.pickedColor}` : `${kit.content} ${kit.lineColor}`}`}
            >
              {folderSelected && (
                <CheckIcon className="size-2 text-accent-fg" />
              )}
            </div>
          )}
          {isSmart ? (
            <FilterIcon className="size-4 shrink-0 text-accent" />
          ) : (
            <FolderIconEl
              icon={folder.icon ?? "folder"}
              className={`size-4 shrink-0 ${folder.color ? "" : "text-accent"}`}
              style={
                folder.color ? { color: folderColor(folder.color) } : undefined
              }
            />
          )}
          {
            <>
              <span className="min-w-0 flex-1 truncate">
                {breadcrumb && (
                  <span className="text-small text-fg-dim truncate me-1">
                    {breadcrumb} /
                  </span>
                )}
                <span className="text-normal font-strong text-fg">
                  {folder.name}
                </span>
              </span>
              {managedBy && (
                <TooltipProvider delayDuration={300}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span
                        data-testid="folder-managed-marker"
                        className="shrink-0"
                      >
                        <LockIcon className="size-3 text-fg-dim" />
                      </span>
                    </TooltipTrigger>
                    <TooltipContent side={endSide}>
                      {t("hosts.managedTooltip", { plugin: managedBy })}
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              )}
              <span
                aria-hidden
                className={`flex items-center gap-1 rounded-pill text-small tabular-nums shrink-0 ms-1 px-1 py-0 ${kit.hoverFill}`}
              >
                <span dir="ltr" className="flex items-center gap-1">
                  {online > 0 && (
                    <span className="text-fg font-strong">{online}</span>
                  )}
                  <span className="text-fg-dim">/{total}</span>
                </span>
              </span>
              {!isGroup && (
                <FolderActions
                  folder={folder}
                  hosts={folderHosts}
                  smart={isSmart}
                  managed={!!managedBy}
                  onOpenAllSessions={onOpenAllSessions}
                  onShareFolder={onShareFolder}
                  onPersonalLogin={
                    loginProtocols.length > 0
                      ? () => setLoginOpen(true)
                      : undefined
                  }
                  onManageFolder={onManageFolder}
                  onDeleteFolder={onDeleteFolder}
                />
              )}
              {canDragFolder && !selectionMode && (
                <RowMoveMenu
                  rowKey={`folder:${folderPath}`}
                  name={folder.name}
                  tabIndex={tabIndex}
                />
              )}
              {loginProtocols.length > 0 && loginOpen && (
                <FolderAuthOverrideModal
                  open={loginOpen}
                  onOpenChange={setLoginOpen}
                  folder={folderPath}
                  sampleHost={sharedHosts[0]}
                  protocols={loginProtocols}
                />
              )}
            </>
          }
        </div>
      </div>
      {!flat && isOpen && (
        <div className={`ms-6 ${kit.lineStart}`}>
          {folder.children.map((child, i) =>
            isFolder(child) ? (
              <FolderItem
                key={i}
                folder={child}
                depth={depth + 1}
                onOpenTab={onOpenTab}
                onEditHost={onEditHost}
                onShareHost={onShareHost}
                onDeleteHost={onDeleteHost}
                onDuplicateHost={onDuplicateHost}
                query={query}
                stripeMap={stripeMap}
                openFolders={openFolders}
                onToggleFolder={onToggleFolder}
                selectionMode={selectionMode}
                selectedHostIds={selectedHostIds}
                onToggleSelect={onToggleSelect}
                onToggleSelectFolder={onToggleSelectFolder}
                openMenuHostId={openMenuHostId}
                onMenuOpenChange={onMenuOpenChange}
                openTrayHostId={openTrayHostId}
                onTrayOpenChange={onTrayOpenChange}
                onManageFolder={onManageFolder}
                onDeleteFolder={onDeleteFolder}
                onOpenAllSessions={onOpenAllSessions}
                onShareFolder={onShareFolder}
                onMoveHostsToFolder={onMoveHostsToFolder}
                draggedHostIds={draggedHostIds}
                onDragHostStart={onDragHostStart}
                onDragEnd={onDragEnd}
                density={density}
                trayTrigger={trayTrigger}
                showTags={showTags}
                openOnDoubleClick={openOnDoubleClick}
                showFolderPaths={showFolderPaths}
                hostClickBehavior={hostClickBehavior}
                arrangeMode={arrangeMode}
                onReorderDrop={onReorderDrop}
                onFolderDragStart={onFolderDragStart}
                onFolderDragEnd={onFolderDragEnd}
              />
            ) : (
              <HostItem
                key={i}
                host={child}
                onOpenTab={(t, options) => onOpenTab(child, t, options)}
                onEditHost={onEditHost ? () => onEditHost(child) : undefined}
                onShareHost={onShareHost ? () => onShareHost(child) : undefined}
                onDelete={() => onDeleteHost(child)}
                onDuplicate={() => onDuplicateHost(child)}
                query={query}
                stripeIndex={stripeMap?.get(child) ?? 0}
                selectionMode={selectionMode}
                selected={selectedHostIds.has(child.id)}
                onToggleSelect={() => onToggleSelect(child.id)}
                isMenuOpen={openMenuHostId === child.id}
                onMenuOpenChange={(open) =>
                  onMenuOpenChange(open ? child.id : null)
                }
                isTrayOpen={openTrayHostId === child.id}
                onTrayOpenChange={(open) =>
                  onTrayOpenChange(open ? child.id : null)
                }
                onDragStart={() => onDragHostStart(child.id)}
                onDragEnd={onDragEnd}
                density={density}
                trayTrigger={trayTrigger}
                showTags={showTags}
                openOnDoubleClick={openOnDoubleClick}
                hostClickBehavior={hostClickBehavior}
                arrangeMode={arrangeMode}
                onReorderDrop={
                  onReorderDrop
                    ? (position) => onReorderDrop(`host:${child.id}`, position)
                    : undefined
                }
              />
            ),
          )}
        </div>
      )}
    </div>
  );
}
