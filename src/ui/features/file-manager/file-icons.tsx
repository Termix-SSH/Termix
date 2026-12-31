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

  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  const Icon = EXTENSION_ICONS.get(ext) ?? File;
  return <Icon className={`${iconClass} ${colorClass}`} />;
};

const EXTENSION_ICONS = new Map(
  (
    [
      [FileText, "txt md readme"],
      [FileImage, "png jpg jpeg gif bmp svg webp"],
      [FileVideo, "mp4 avi mkv mov"],
      [FileAudio, "mp3 wav flac ogg"],
      [Archive, "zip tar gz rar 7z"],
      [Code, "js ts jsx tsx py java cpp c cs php rb go rs"],
      [Settings, "json xml yaml yml toml ini conf config"],
    ] as const
  ).flatMap(([icon, extensions]) =>
    extensions.split(" ").map((extension) => [extension, icon] as const),
  ),
);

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
