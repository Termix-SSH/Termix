import { useTranslation } from "@/app-api";
import { Spinner } from "@/components/spinner";
import { Input } from "@/components/input";
import {
  PackageIcon as Archive,
  CodeSquareIcon as Code,
  FileIcon as File,
  PlayIcon as FileAudio,
  EyeIcon as FileImage,
  LinkIcon as FileSymlink,
  NoteIcon as FileText,
  DeviceCameraVideoIcon as FileVideo,
  FileDirectoryIcon as Folder,
  LinkIcon as FolderSymlink,
  GearIcon as Settings,
} from "@/components/icons";
import React, { useCallback, useEffect, useRef, useState } from "react";
import type { CreateIntent } from "./file-manager-types.ts";
import { formatFileSize } from "./file-manager-utils.ts";
import { type ResizableColumnSpec } from "./hooks/useResizableColumns.ts";
import type { FileItem } from "./host-types";
export function DirSize({ v }: { v: number | null | undefined }) {
  if (v === undefined) return <Spinner className="inline size-icon" />;
  return <>{v === null ? "-" : formatFileSize(v)}</>;
}
export const LIST_COLUMNS: ResizableColumnSpec[] = [
  {
    key: "modified",
    labelKey: "fileManager.modified",
    defaultWidth: 120,
    minWidth: 70,
  },
  {
    key: "owner",
    labelKey: "fileManager.owner",
    defaultWidth: 150,
    minWidth: 60,
  },
  { key: "size", labelKey: "fileManager.size", defaultWidth: 80, minWidth: 56 },
  {
    key: "permissions",
    labelKey: "fileManager.permissions",
    defaultWidth: 90,
    minWidth: 70,
  },
];
export const LIST_COLUMNS_STORAGE_KEY = "termix:file-manager:columns:remote";
export interface DragState {
  /**
   * internal: rows of this grid being moved around
   * external: files dragged in from the OS
   * local: entries dragged from the desktop app's local pane
   */
  type: "none" | "internal" | "external" | "local";
  files: FileItem[];
  draggedFiles?: FileItem[];
  target?: FileItem;
  counter: number;
  mousePosition?: { x: number; y: number };
}
export interface FileManagerGridProps {
  files: FileItem[];
  /** Extra status drawn in the footer, between the item and selection counts. */
  availableSpace?: string | null;
  footerStatus?: React.ReactNode;
  /** Show a spinner instead of the empty-folder text while a listing is in flight. */
  isLoading?: boolean;
  /** Why the folder could not be listed; shown instead of "empty". */
  listError?: string | null;
  /** Active name filter; when it leaves nothing to show, the empty state names it. */
  searchQuery?: string;
  selectedFiles: FileItem[];
  /** Paths being moved to the trash: shown dimmed and not interactive. */
  deletingPaths?: ReadonlySet<string>;
  onFileOpen: (file: FileItem) => void;
  onFileIntent?: (file: FileItem) => void;
  onDirectoryHover?: (file: FileItem) => void;
  onDirectoryLeave?: (file: FileItem) => void;
  onSelectionChange: (files: FileItem[]) => void;
  onRefresh: () => void;
  onUpload?: (files: FileList) => void;
  /** OS drop that contains at least one directory (needs a recursive walk). */
  onUploadItems?: (entries: FileSystemEntry[]) => void;
  /** Entries dragged from the local pane; `targetDir` when dropped on a folder. */
  onLocalFilesDrop?: (localPaths: string[], targetDir?: FileItem) => void;
  onDownload?: (files: FileItem[]) => void;
  onContextMenu?: (event: React.MouseEvent, file?: FileItem) => void;
  viewMode?: "grid" | "list";
  density?: "comfortable" | "compact";
  onRename?: (file: FileItem, newName: string) => void;
  editingFile?: FileItem | null;
  onStartEdit?: (file: FileItem) => void;
  onCancelEdit?: () => void;
  /** Shift+Delete asks for `permanent`, skipping the trash. */
  onDelete?: (files: FileItem[], options?: { permanent?: boolean }) => void;
  onCopy?: (files: FileItem[]) => void;
  onCut?: (files: FileItem[]) => void;
  onPaste?: () => void;
  onUndo?: () => void;
  sessionId?: string;
  onPaneDrop?: (
    sessionId: string,
    files: FileItem[],
    folder?: FileItem,
  ) => void;
  onFileDrop?: (draggedFiles: FileItem[], targetFile: FileItem) => void;
  onFileDiff?: (file1: FileItem, file2: FileItem) => void;
  onSystemDragStart?: (files: FileItem[]) => boolean | void;
  dirSizes?: Record<string, number | null>;
  onSystemPrefetch?: (files: FileItem[]) => void;
  onSystemDragEnd?: (e: DragEvent, files: FileItem[]) => void;
  hasClipboard?: boolean;
  createIntent?: CreateIntent | null;
  onConfirmCreate?: (name: string) => void;
  onCancelCreate?: () => void;
  onNewFile?: () => void;
  onNewFolder?: () => void;
  sortBy?: "name" | "modified" | "size";
  sortOrder?: "asc" | "desc";
  onSortChange?: (field: "name" | "modified" | "size") => void;
  /**
   * Parent of the listed directory. When set (together with onNavigateUp) a
   * pinned ".." entry is shown first; double-click goes up and drops on it
   * target the parent folder.
   */
  parentPath?: string | null;
  onNavigateUp?: () => void;
}
export const getFileTypeColor = (file: FileItem): string => {
  if (file.type === "directory") {
    return "text-accent-brand";
  }

  if (file.type === "link") {
    return "text-accent";
  }

  return "text-muted-foreground";
};
export const getFileIcon = (
  file: FileItem,
  viewMode: "grid" | "list" = "grid",
  compact = false,
) => {
  const iconClass = compact
    ? viewMode === "grid"
      ? "size-6"
      : "size-4"
    : viewMode === "grid"
      ? "size-control"
      : "size-6";
  const colorClass = getFileTypeColor(file);

  if (file.type === "directory") {
    return <Folder className={`${iconClass} ${colorClass}`} />;
  }

  if (file.type === "link" && file.linkTargetType === "directory") {
    return <FolderSymlink className={`${iconClass} ${colorClass}`} />;
  }

  if (file.type === "link") {
    return <FileSymlink className={`${iconClass} ${colorClass}`} />;
  }

  const ext = file.name.split(".").pop()?.toLowerCase();

  switch (ext) {
    case "txt":
    case "md":
    case "readme":
      return <FileText className={`${iconClass} ${colorClass}`} />;
    case "png":
    case "jpg":
    case "jpeg":
    case "gif":
    case "bmp":
    case "svg":
      return <FileImage className={`${iconClass} ${colorClass}`} />;
    case "mp4":
    case "avi":
    case "mkv":
    case "mov":
      return <FileVideo className={`${iconClass} ${colorClass}`} />;
    case "mp3":
    case "wav":
    case "flac":
    case "ogg":
      return <FileAudio className={`${iconClass} ${colorClass}`} />;
    case "zip":
    case "tar":
    case "gz":
    case "rar":
    case "7z":
      return <Archive className={`${iconClass} ${colorClass}`} />;
    case "js":
    case "ts":
    case "jsx":
    case "tsx":
    case "py":
    case "java":
    case "cpp":
    case "c":
    case "cs":
    case "php":
    case "rb":
    case "go":
    case "rs":
      return <Code className={`${iconClass} ${colorClass}`} />;
    case "json":
    case "xml":
    case "yaml":
    case "yml":
    case "toml":
    case "ini":
    case "conf":
    case "config":
      return <Settings className={`${iconClass} ${colorClass}`} />;
    default:
      return <File className={`${iconClass} ${colorClass}`} />;
  }
};
export function CreateIntentGridItem({
  intent,
  onConfirm,
  onCancel,
}: {
  intent: CreateIntent;
  onConfirm?: (name: string) => void;
  onCancel?: () => void;
}) {
  const { t } = useTranslation();
  const [inputName, setInputName] = useState(intent.currentName);
  const inputRef = useRef<HTMLInputElement>(null);
  const doneRef = useRef(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (inputRef.current) {
        inputRef.current.focus();
        inputRef.current.select();
      }
    }, 50);
    return () => clearTimeout(timer);
  }, [intent.id]);

  const commit = useCallback(
    (name: string) => {
      if (doneRef.current) return;
      doneRef.current = true;
      if (name) {
        onConfirm?.(name);
      } else {
        onCancel?.();
      }
    },
    [onConfirm, onCancel],
  );

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      // Stop the global grid Enter-to-open shortcut firing after the input unmounts.
      e.stopPropagation();
      commit(inputName.trim());
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (doneRef.current) return;
      doneRef.current = true;
      onCancel?.();
    }
  };

  return (
    <div
      className="group flex flex-col items-center p-3 rounded-none"
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="mb-2">
        {intent.type === "directory" ? (
          <Folder className="size-control text-accent-brand" />
        ) : (
          <File className="size-control text-accent-brand" />
        )}
      </div>
      <Input
        ref={inputRef}
        type="text"
        value={inputName}
        onChange={(e) => setInputName(e.target.value)}
        onKeyDown={handleKeyDown}
        onBlur={() => commit(inputName.trim())}
        className="w-full max-w-full px-2 py-1 text-small text-center rounded-none"
        placeholder={
          intent.type === "directory"
            ? t("fileManager.folderName")
            : t("fileManager.fileName")
        }
      />
    </div>
  );
}
export function CreateIntentListItem({
  intent,
  onConfirm,
  onCancel,
  gridTemplateColumns,
}: {
  intent: CreateIntent;
  onConfirm?: (name: string) => void;
  onCancel?: () => void;
  gridTemplateColumns?: string;
}) {
  const { t } = useTranslation();
  const [inputName, setInputName] = useState(intent.currentName);
  const inputRef = useRef<HTMLInputElement>(null);
  const doneRef = useRef(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (inputRef.current) {
        inputRef.current.focus();
        inputRef.current.select();
      }
    }, 50);
    return () => clearTimeout(timer);
  }, [intent.id]);

  const commit = useCallback(
    (name: string) => {
      if (doneRef.current) return;
      doneRef.current = true;
      if (name) {
        onConfirm?.(name);
      } else {
        onCancel?.();
      }
    },
    [onConfirm, onCancel],
  );

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      // Stop the global grid Enter-to-open shortcut firing after the input unmounts.
      e.stopPropagation();
      commit(inputName.trim());
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (doneRef.current) return;
      doneRef.current = true;
      onCancel?.();
    }
  };

  return (
    <div
      className="grid gap-2 px-3 py-2 items-center rounded-none"
      style={{
        gridTemplateColumns: gridTemplateColumns ?? "minmax(0, 1fr)",
      }}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-center gap-3">
        <div className="shrink-0">
          {intent.type === "directory" ? (
            <Folder className="size-4 text-accent-brand" />
          ) : (
            <File className="size-4 text-accent-brand" />
          )}
        </div>
        <Input
          ref={inputRef}
          type="text"
          value={inputName}
          onChange={(e) => setInputName(e.target.value)}
          onKeyDown={handleKeyDown}
          onBlur={() => commit(inputName.trim())}
          className="flex-1 min-w-0 max-w-full px-2 py-1 text-small rounded-none"
          placeholder={
            intent.type === "directory"
              ? t("fileManager.folderName")
              : t("fileManager.fileName")
          }
        />
      </div>
    </div>
  );
}
