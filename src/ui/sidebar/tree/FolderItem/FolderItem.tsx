import { useEndSide } from "@/i18n/direction";

import { folderColor } from "@/theme/tag-colors";
import { rem } from "@/lib/rem";
import type { HostFolder } from "@/types/ui-types";
import { FolderIconEl } from "@/components/folder-style";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/tooltip";
import { useTranslation } from "@/app-api";
import { useState } from "react";
import {
  ChevronRightIcon,
  FilterIcon,
  GrabberIcon,
  LockIcon,
} from "@/components/icons";
import { statusCheckEnabled } from "@/sidebar/tree/HostItem/host-row-format";
import { collectAllHosts } from "../visible-rows";
import { RowMoveMenu } from "../RowMoveMenu";
import { RowContextMenu } from "@/components/row-actions";
import { FolderActions } from "./FolderActions";
import { useFolderActions } from "./use-folder-actions";

import {
  authOverrideProtocols,
  canOverrideHostAuth,
} from "@/hosts/editor/host-permissions";
import { lazyPart } from "@/lib/lazy-part";
import { kit } from "@/components/kit-looks";
import { CheckboxMark } from "@/components/checkbox";
import { folderHostCount } from "@/sidebar/tree/FolderItem/folder-host-count";

const FolderAuthOverrideModal = lazyPart(() =>
  import("@/sidebar/FolderAuthOverrideModal").then(
    (m) => m.FolderAuthOverrideModal,
  ),
);

/** A folder's row in the tree. The rows under it are drawn by the tree. */
export function FolderItem({
  folder,
  depth,
  searching,
  open: isOpen,
  onToggleFolder,
  selectionMode,
  selectedHostIds,
  onToggleSelectFolder,
  onManageFolder,
  onDeleteFolder,
  onOpenAllSessions,
  onShareFolder,
  onMoveHostsToFolder,
  onMoveFolderInto,
  draggedHostIds,
  stripeIndex,
  showFolderPaths = true,
  arrangeMode = false,
  isDragging = false,
  onReorderDrop,
  onFolderDragStart,
  onFolderDragEnd,
  reorderEdge,
  onReorderHoverChange,
  tabIndex = 0,
  setSize,
  posInSet,
}: {
  folder: HostFolder;
  depth: number;
  /** While searching every folder is open and a click does not close it. */
  searching: boolean;
  open: boolean;
  onToggleFolder: (name: string) => void;
  selectionMode: boolean;
  selectedHostIds: Set<string>;
  onToggleSelectFolder: (folder: HostFolder) => void;
  onManageFolder: (folder: HostFolder) => void;
  onDeleteFolder: (folder: HostFolder) => void;
  onOpenAllSessions: (folder: HostFolder) => void;
  onShareFolder?: (folder: HostFolder) => void;
  onMoveHostsToFolder: (hostIds: string[], targetPath: string) => void;
  onMoveFolderInto?: (targetPath: string) => void;
  draggedHostIds: string[] | null;
  stripeIndex: number;
  /** When false, nested folders hide the parent-path breadcrumb before their name. */
  showFolderPaths?: boolean;
  /** When true (rearranging unlocked), the header can be dragged and its
   * top/bottom edges become reorder drop zones. The middle still accepts
   * hosts dropped into the folder. */
  arrangeMode?: boolean;
  /** True while this folder is the one being dragged. */
  isDragging?: boolean;
  onReorderDrop?: (targetKey: string, position: "before" | "after") => void;
  onFolderDragStart?: (folderPath: string) => void;
  onFolderDragEnd?: () => void;
  /** The edge a dragged row would land on, while this folder is the target.
   * The tree keeps it, so only one row can show it. */
  reorderEdge: "before" | "after" | null;
  onReorderHoverChange?: (edge: "before" | "after" | null) => void;
  tabIndex?: number;
  /** Where the row is among the rows beside it, for screen readers. */
  setSize?: number;
  posInSet?: number;
}) {
  const { t } = useTranslation();
  const endSide = useEndSide();
  const total = folderHostCount(folder);
  const folderHosts = collectAllHosts(folder.children);
  // The tree puts each host's live status on it.
  const online = folderHosts.filter(
    (h) => statusCheckEnabled(h) && h.status === "online",
  ).length;
  const [dragOver, setDragOver] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);

  const folderPath = folder.path ?? folder.name;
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
  const sharedHosts = virtual ? [] : folderHosts.filter((h) => h.isShared);
  const loginProtocols =
    sharedHosts.length > 0
      ? authOverrideProtocols().filter((protocol) =>
          sharedHosts.some((h) => canOverrideHostAuth(h, protocol)),
        )
      : [];
  // It belongs to whoever shared the hosts, so nothing here can change it.
  const foreign =
    !virtual &&
    !folder.saved &&
    sharedHosts.length > 0 &&
    sharedHosts.length === folderHosts.length;
  // A folder whose hosts are all managed by a plugin is managed too.
  const managedBy =
    !isSmart && folderHosts.length > 0 && folderHosts.every((h) => h.lock)
      ? folderHosts[0].lock?.pluginName
      : null;
  const actions = useFolderActions({
    folder,
    hosts: folderHosts,
    smart: isSmart,
    managed: !!managedBy,
    foreign,
    onOpenAllSessions,
    onShareFolder,
    onPersonalLogin:
      loginProtocols.length > 0 ? () => setLoginOpen(true) : undefined,
    onManageFolder,
    onDeleteFolder,
  });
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
        <RowContextMenu actions={isGroup ? undefined : actions}>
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
            aria-selected={
              selectionMode && !isGroup ? folderSelected : undefined
            }
            tabIndex={tabIndex}
            data-folder-path={virtual ? undefined : folderPath}
            aria-expanded={isOpen}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget) return;
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                if (e.key === " " && selectionMode && !isGroup)
                  onToggleSelectFolder(folder);
                else if (!searching) onToggleFolder(folderPath);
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
            onClick={() => !searching && onToggleFolder(folderPath)}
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
                className="flex shrink-0"
              >
                <CheckboxMark checked={folderSelected} />
              </div>
            )}
            {isSmart ? (
              <FilterIcon className="size-4 shrink-0 text-accent" />
            ) : (
              <FolderIconEl
                icon={folder.icon ?? "folder"}
                className={`size-4 shrink-0 ${folder.color ? "" : "text-accent"}`}
                style={
                  folder.color
                    ? { color: folderColor(folder.color) }
                    : undefined
                }
              />
            )}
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
            {!isGroup && <FolderActions actions={actions} />}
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
          </div>
        </RowContextMenu>
      </div>
    </div>
  );
}
