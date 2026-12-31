import type React from "react";
import type { FileItem } from "./host-types";
import type { FileManagerGridProps } from "./file-grid-parts";
import type { useGridDrag } from "./useGridDrag";
import type { useGridLayout } from "./useGridLayout";
import type { useGridRename } from "./useGridRename";
import type { useGridSelection } from "./useGridSelection";

interface EntrySources {
  props: FileManagerGridProps;
  layout: ReturnType<typeof useGridLayout>;
  drag: ReturnType<typeof useGridDrag>;
  selection: ReturnType<typeof useGridSelection>;
  rename: ReturnType<typeof useGridRename>;
  activePath: string | null | undefined;
}

/** What one file looks like and answers to, the same in both views. */
export function fileEntries({
  props,
  layout,
  drag,
  selection,
  rename,
  activePath,
}: EntrySources) {
  return (file: FileItem) => {
    const editing = props.editingFile?.path === file.path;
    const isFolder = file.type === "directory";
    return {
      editing,
      selected: layout.selectedPaths.has(file.path),
      active: file.path === activePath,
      dropTarget: layout.dragState.target?.path === file.path,
      dragged: layout.dragPaths.has(file.path),
      deleting: !!props.deletingPaths?.has(file.path),
      handlers: {
        "data-file-path": file.path,
        // A row being renamed can't drag, so the mouse selects text.
        draggable: !editing,
        onMouseDown: () => drag.prefetchFor(file),
        onClick: (e: React.MouseEvent) => selection.handleFileClick(file, e),
        onMouseEnter: () => {
          if (isFolder) props.onDirectoryHover?.(file);
        },
        onMouseLeave: () => {
          if (isFolder) props.onDirectoryLeave?.(file);
        },
        onContextMenu: (e: React.MouseEvent) => {
          e.preventDefault();
          e.stopPropagation();
          props.onContextMenu?.(e, file);
        },
        onDragStart: (e: React.DragEvent) => drag.handleFileDragStart(e, file),
        onDragOver: (e: React.DragEvent) => drag.handleFileDragOver(e, file),
        onDragLeave: (e: React.DragEvent) => drag.handleFileDragLeave(e, file),
        onDrop: (e: React.DragEvent) => drag.handleFileDrop(e, file),
        onDragEnd: drag.handleFileDragEnd,
      },
      renameInput: {
        ref: rename.editInputRef,
        type: "text",
        "aria-label": layout.t("fileManager.newNameFor", { name: file.name }),
        value: layout.editingName,
        onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
          layout.setEditingName(e.target.value),
        onKeyDown: rename.handleEditKeyDown,
        onBlur: rename.handleEditConfirm,
        onClick: (e: React.MouseEvent) => e.stopPropagation(),
        onMouseDown: (e: React.MouseEvent) => e.stopPropagation(),
      },
    };
  };
}

export type EntryFor = ReturnType<typeof fileEntries>;
