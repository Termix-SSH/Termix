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
import type { ResizableColumnSpec } from "@/features/file-manager/hooks/useResizableColumns";
import type { FileItem } from "@/features/file-manager/host-types";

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
export const getFileTypeColor = (file: FileItem): string => {
  if (file.type === "directory") {
    return "text-accent";
  }

  if (file.type === "link") {
    return "text-accent";
  }

  return "text-fg-dim";
};
