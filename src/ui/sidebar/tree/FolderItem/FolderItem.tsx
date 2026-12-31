import { useState, type KeyboardEvent } from "react";
import { useTranslation } from "@/app-api";
import { ChevronRightIcon, GrabberIcon } from "@/components/icons";
import { RowContextMenu } from "@/components/row-actions";
import { lazyPart } from "@/lib/lazy-part";
import { rem } from "@/lib/rem";
import type { HostFolder } from "@/types/ui-types";
import { RowMoveMenu } from "../RowMoveMenu";
import { FolderActions } from "./FolderActions";
import { folderRowClass, folderRowModel } from "./folder-row-model";
import {
  FolderCount,
  FolderMark,
  FolderName,
  FolderSelectBox,
  ManagedFolderMark,
} from "./FolderRowParts";
import { useFolderActions } from "./use-folder-actions";
import { useFolderRowDrag } from "./use-folder-row-drag";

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
  const [loginOpen, setLoginOpen] = useState(false);
  const model = folderRowModel(folder, showFolderPaths);
  const { path, isGroup, virtual, hosts, breadcrumb } = model;
  const actions = useFolderActions({
    folder,
    hosts,
    smart: model.isSmart,
    managed: !!model.managedBy,
    foreign: model.foreign,
    onOpenAllSessions,
    onShareFolder,
    onPersonalLogin:
      model.loginProtocols.length > 0 ? () => setLoginOpen(true) : undefined,
    onManageFolder,
    onDeleteFolder,
  });
  const drag = useFolderRowDrag({
    path,
    virtual,
    foreign: model.foreign,
    arrangeMode,
    draggedHostIds,
    onMoveHostsToFolder,
    onMoveFolderInto,
    onReorderDrop,
    onFolderDragStart,
    onFolderDragEnd,
    reorderEdge,
    onReorderHoverChange,
  });
  const selected =
    hosts.length > 0 && hosts.every((h) => selectedHostIds.has(h.id));
  const toggle = () => !searching && onToggleFolder(path);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    if (e.key === " " && selectionMode && !isGroup)
      onToggleSelectFolder(folder);
    else toggle();
  };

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
              t("hosts.folderCount", {
                online: model.online,
                total: model.total,
              }),
            ]
              .filter(Boolean)
              .join(" ")}
            aria-level={depth + 1}
            aria-setsize={setSize}
            aria-posinset={posInSet}
            aria-selected={selectionMode && !isGroup ? selected : undefined}
            tabIndex={tabIndex}
            data-folder-path={virtual ? undefined : path}
            aria-expanded={isOpen}
            onKeyDown={onKeyDown}
            {...drag.dragProps}
            onClick={toggle}
            className={folderRowClass({
              canDrag: drag.canDrag,
              shaded: isOpen || stripeIndex % 2 === 1,
              dropTarget: drag.dragOver,
              dragging: isDragging,
            })}
          >
            {drag.canDrag && (
              <GrabberIcon className="size-3 shrink-0 text-fg-dim group-hover/folder:text-fg-dim" />
            )}
            <ChevronRightIcon
              className={`size-icon shrink-0 text-fg-dim ${isOpen ? "rotate-90" : ""}`}
            />
            {selectionMode && !isGroup && hosts.length > 0 && (
              <FolderSelectBox
                checked={selected}
                onToggle={() => onToggleSelectFolder(folder)}
              />
            )}
            <FolderMark folder={folder} smart={model.isSmart} />
            <FolderName name={folder.name} breadcrumb={breadcrumb} />
            {model.managedBy && (
              <ManagedFolderMark pluginName={model.managedBy} />
            )}
            <FolderCount online={model.online} total={model.total} />
            {!isGroup && <FolderActions actions={actions} />}
            {drag.canDrag && !selectionMode && (
              <RowMoveMenu
                rowKey={`folder:${path}`}
                name={folder.name}
                tabIndex={tabIndex}
              />
            )}
          </div>
        </RowContextMenu>
        {/* Outside the row: a dialog's clicks must not reach it. */}
        {model.loginProtocols.length > 0 && loginOpen && (
          <FolderAuthOverrideModal
            open={loginOpen}
            onOpenChange={setLoginOpen}
            folder={path}
            sampleHost={model.sharedHosts[0]}
            protocols={model.loginProtocols}
          />
        )}
      </div>
    </div>
  );
}
