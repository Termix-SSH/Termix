import React from "react";

import {
  ArrowDownIcon,
  ArrowRightIcon,
  ArrowSwitchIcon,
  BookmarkIcon,
  CopyIcon,
  DiffIcon,
  DownloadIcon,
  EyeIcon,
  FileBinaryIcon,
  FileAddedIcon,
  FileDirectoryIcon,
  FileSymlinkFileIcon,
  FileZipIcon,
  InfoIcon,
  LinkExternalIcon,
  LinkIcon,
  LockIcon,
  PasteIcon,
  PencilIcon,
  PlayIcon,
  StarIcon,
  SyncIcon,
  TerminalIcon,
  TrashIcon,
  UploadIcon,
} from "@/components/icons";
import { useTranslation } from "@/app-api";

import { PointMenu } from "@/components/point-menu";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
} from "@/components/dropdown-menu";

interface FileItem {
  name: string;
  type: "file" | "directory" | "link";
  path: string;
  size?: number;
  modified?: string;
  permissions?: string;
  owner?: string;
  group?: string;
  executable?: boolean;
}

interface ContextMenuProps {
  x: number;
  y: number;
  files: FileItem[];
  isVisible: boolean;
  onClose: () => void;
  onDownload?: (files: FileItem[]) => void;
  canDownloadFolders?: boolean;
  /** Folders go to the desktop's local pane instead of as an archive. */
  downloadFoldersToLocalPane?: boolean;
  onRename?: (file: FileItem) => void;
  onCopy?: (files: FileItem[]) => void;
  onCut?: (files: FileItem[]) => void;
  onDelete?: (files: FileItem[]) => void;
  onProperties?: (file: FileItem) => void;
  onUpload?: () => void;
  onNewFolder?: () => void;
  onNewFile?: () => void;
  onRefresh?: () => void;
  onPaste?: () => void;
  onPreview?: (file: FileItem) => void;
  onFollow?: (file: FileItem) => void;
  onOpenHex?: (file: FileItem) => void;
  onChangePermissions?: (file: FileItem) => void;
  /** Without a file, a new link in this folder; with one, a link to it. */
  onCreateLink?: (file?: FileItem) => void;
  onEditLink?: (file: FileItem) => void;
  onOpenExternally?: (file: FileItem) => void;
  hasClipboard?: boolean;
  onDragToDesktop?: () => void;
  onOpenTerminal?: (path: string) => void;
  onRunExecutable?: (file: FileItem) => void;
  onPinFile?: (file: FileItem) => void;
  onUnpinFile?: (file: FileItem) => void;
  onAddShortcut?: (path: string) => void;
  isPinned?: (file: FileItem) => boolean;
  currentPath?: string;
  onExtractArchive?: (file: FileItem) => void;
  onCompress?: (files: FileItem[]) => void;
  onCopyPath?: (files: FileItem[]) => void;
  onCopyFolderLink?: (path: string) => void;
  onTransferToHost?: (files: FileItem[], move: boolean) => void;
  /** The other side of the SFTP page. */
  peer?: {
    peerName?: string;
    onSend?: (files: FileItem[], move: boolean) => void;
  };
}

interface MenuItem {
  icon: React.ReactNode;
  label: string;
  action: () => void;
  shortcut?: string;
  separator?: boolean;
  disabled?: boolean;
  danger?: boolean;
}

export function FileManagerContextMenu({
  x,
  y,
  files,
  isVisible,
  onClose,
  onDownload,
  canDownloadFolders = false,
  downloadFoldersToLocalPane = false,
  onRename,
  onCopy,
  onCut,
  onDelete,
  onProperties,
  onUpload,
  onNewFolder,
  onNewFile,
  onRefresh,
  onPaste,
  onPreview,
  onFollow,
  onOpenHex,
  onChangePermissions,
  onCreateLink,
  onEditLink,
  onOpenExternally,
  hasClipboard = false,
  onDragToDesktop,
  onOpenTerminal,
  onRunExecutable,
  onPinFile,
  onUnpinFile,
  onAddShortcut,
  isPinned,
  currentPath,
  onExtractArchive,
  onCompress,
  onCopyPath,
  onCopyFolderLink,
  onTransferToHost,
  peer,
}: ContextMenuProps) {
  const { t } = useTranslation();
  if (!isVisible) return null;

  const isFileContext = files.length > 0;
  const isSingleFile = files.length === 1;
  const isMultipleFiles = files.length > 1;
  const hasFiles = files.some((f) => f.type === "file");
  const hasExecutableFiles = files.some(
    (f) => f.type === "file" && f.executable,
  );

  const menuItems: MenuItem[] = [];

  if (isFileContext) {
    if (onOpenTerminal) {
      const targetPath = isSingleFile
        ? files[0].type === "directory"
          ? files[0].path
          : files[0].path.substring(0, files[0].path.lastIndexOf("/"))
        : files[0].path.substring(0, files[0].path.lastIndexOf("/"));

      menuItems.push({
        icon: <TerminalIcon className="size-icon" />,
        label:
          files[0].type === "directory"
            ? t("fileManager.openTerminalInFolder")
            : t("fileManager.openTerminalInFileLocation"),
        action: () => onOpenTerminal(targetPath),
        shortcut: "Ctrl+Shift+T",
      });
    }

    if (isSingleFile && hasExecutableFiles && onRunExecutable) {
      menuItems.push({
        icon: <PlayIcon className="size-icon" />,
        label: t("fileManager.run"),
        action: () => onRunExecutable(files[0]),
        shortcut: "Enter",
      });
    }

    if (
      onOpenTerminal ||
      (isSingleFile && hasExecutableFiles && onRunExecutable)
    ) {
      menuItems.push({ separator: true } as MenuItem);
    }

    if (hasFiles && onPreview) {
      menuItems.push({
        icon: <EyeIcon className="size-icon" />,
        label: t("fileManager.preview"),
        action: () => onPreview(files[0]),
        disabled: !isSingleFile || files[0].type !== "file",
      });
    }

    if (isSingleFile && files[0].type === "file" && onFollow) {
      menuItems.push({
        icon: <ArrowDownIcon className="size-icon" />,
        label: t("fileManager.follow.follow"),
        action: () => onFollow(files[0]),
      });
    }

    if (isSingleFile && files[0].type === "file" && onOpenHex) {
      menuItems.push({
        icon: <FileBinaryIcon className="size-icon" />,
        label: t("fileManager.openAsHex"),
        action: () => onOpenHex(files[0]),
      });
    }

    if (hasFiles && onOpenExternally) {
      menuItems.push({
        icon: <LinkExternalIcon className="size-icon" />,
        label: t("fileManager.openExternalEditor"),
        action: () => onOpenExternally(files[0]),
        disabled: !isSingleFile || files[0].type !== "file",
      });
    }
    if (
      onDownload &&
      (hasFiles ||
        (canDownloadFolders && files.some((file) => file.type === "directory")))
    ) {
      menuItems.push({
        icon: <DownloadIcon className="size-icon" />,
        label:
          canDownloadFolders && files.some((file) => file.type === "directory")
            ? downloadFoldersToLocalPane
              ? t("fileManager.downloadToLocalFolder")
              : t("fileManager.downloadFolderAsArchive")
            : isMultipleFiles
              ? t("fileManager.downloadFiles", { count: files.length })
              : t("fileManager.downloadFile"),
        action: () => onDownload(files),
        shortcut: "Ctrl+D",
      });
    }

    const send = peer?.onSend;
    if (isFileContext && send && peer?.peerName) {
      const name = peer.peerName;
      menuItems.push({
        icon: <ArrowRightIcon className="size-icon" />,
        label: t("sftpTransfer.copyTo", { name }),
        action: () => send(files, false),
      });
      menuItems.push({
        icon: <ArrowRightIcon className="size-icon" />,
        label: t("sftpTransfer.moveTo", { name }),
        action: () => send(files, true),
      });
    }

    if (isFileContext && onTransferToHost) {
      const isOnlyDirectories =
        files.length > 0 && files.every((f) => f.type === "directory");
      menuItems.push({
        icon: <ArrowSwitchIcon className="size-icon" />,
        label: isMultipleFiles
          ? t("transfer.copyItemsToHost", { count: files.length })
          : isOnlyDirectories && isSingleFile
            ? t("transfer.copyFolderToHost")
            : t("transfer.copyToHost"),
        action: () => onTransferToHost(files, false),
      });
      menuItems.push({
        icon: <ArrowSwitchIcon className="size-icon" />,
        label: isMultipleFiles
          ? t("transfer.moveItemsToHost", { count: files.length })
          : isOnlyDirectories && isSingleFile
            ? t("transfer.moveFolderToHost")
            : t("transfer.moveToHost"),
        action: () => onTransferToHost(files, true),
      });
    }

    if (isSingleFile && files[0].type === "file" && onExtractArchive) {
      const fileName = files[0].name.toLowerCase();
      const isArchive =
        fileName.endsWith(".zip") ||
        fileName.endsWith(".tar") ||
        fileName.endsWith(".tar.gz") ||
        fileName.endsWith(".tgz") ||
        fileName.endsWith(".tar.bz2") ||
        fileName.endsWith(".tbz2") ||
        fileName.endsWith(".tar.xz") ||
        fileName.endsWith(".gz") ||
        fileName.endsWith(".bz2") ||
        fileName.endsWith(".xz") ||
        fileName.endsWith(".7z") ||
        fileName.endsWith(".rar");

      if (isArchive) {
        menuItems.push({
          icon: <FileZipIcon className="size-icon" />,
          label: t("fileManager.extractArchive"),
          action: () => onExtractArchive(files[0]),
          shortcut: "Ctrl+E",
        });
      }
    }

    if (isFileContext && onCompress) {
      menuItems.push({
        icon: <FileZipIcon className="size-icon" />,
        label: isMultipleFiles
          ? t("fileManager.compressFiles")
          : t("fileManager.compressFile"),
        action: () => onCompress(files),
        shortcut: "Ctrl+Shift+C",
      });
    }

    if (isSingleFile) {
      const isCurrentlyPinned = isPinned ? isPinned(files[0]) : false;

      if (isCurrentlyPinned && onUnpinFile) {
        menuItems.push({
          icon: <StarIcon className="size-icon fill-accent text-accent" />,
          label: t(
            files[0].type === "directory"
              ? "fileManager.unpinFolder"
              : "fileManager.unpinFile",
          ),
          action: () => onUnpinFile(files[0]),
        });
      } else if (!isCurrentlyPinned && onPinFile) {
        menuItems.push({
          icon: <StarIcon className="size-icon" />,
          label: t(
            files[0].type === "directory"
              ? "fileManager.pinFolder"
              : "fileManager.pinFile",
          ),
          action: () => onPinFile(files[0]),
        });
      }
    }

    if (isSingleFile && files[0].type === "directory" && onAddShortcut) {
      menuItems.push({
        icon: <BookmarkIcon className="size-icon" />,
        label: t("fileManager.addToShortcuts"),
        action: () => onAddShortcut(files[0].path),
      });
    }

    if (isSingleFile && files[0].type === "directory" && onCopyFolderLink) {
      menuItems.push({
        icon: <LinkIcon className="size-icon" />,
        label: t("fileManager.copyFolderLink"),
        action: () => onCopyFolderLink(files[0].path),
      });
    }

    if (
      (hasFiles && (onPreview || onDragToDesktop)) ||
      (isSingleFile &&
        files[0].type === "file" &&
        (onPinFile || onUnpinFile)) ||
      (isSingleFile &&
        files[0].type === "directory" &&
        (onAddShortcut || onCopyFolderLink))
    ) {
      menuItems.push({ separator: true } as MenuItem);
    }

    if (isSingleFile && onRename) {
      menuItems.push({
        icon: <PencilIcon className="size-icon" />,
        label: t("fileManager.rename"),
        action: () => onRename(files[0]),
        shortcut: "F2",
      });
    }

    if (onCopy) {
      menuItems.push({
        icon: <CopyIcon className="size-icon" />,
        label: isMultipleFiles
          ? t("fileManager.copyFiles", { count: files.length })
          : t("fileManager.copy"),
        action: () => onCopy(files),
        shortcut: "Ctrl+C",
      });
    }

    if (onCut) {
      menuItems.push({
        icon: <DiffIcon className="size-icon" />,
        label: isMultipleFiles
          ? t("fileManager.cutFiles", { count: files.length })
          : t("fileManager.cut"),
        action: () => onCut(files),
        shortcut: "Ctrl+X",
      });
    }

    if (onCopyPath) {
      menuItems.push({
        icon: <PasteIcon className="size-icon" />,
        label: isMultipleFiles
          ? t("fileManager.copyPaths")
          : t("fileManager.copyPath"),
        action: () => onCopyPath(files),
        shortcut: "Ctrl+Shift+P",
      });
    }

    if ((isSingleFile && onRename) || onCopy || onCut || onCopyPath) {
      menuItems.push({ separator: true } as MenuItem);
    }

    if (isSingleFile && files[0].type === "link" && onEditLink) {
      menuItems.push({
        icon: <LinkIcon className="size-icon" />,
        label: t("fileManager.links.edit"),
        action: () => onEditLink(files[0]),
      });
    }

    if (isSingleFile && onCreateLink) {
      menuItems.push({
        icon: <FileSymlinkFileIcon className="size-icon" />,
        label: t("fileManager.links.createTo"),
        action: () => onCreateLink(files[0]),
      });
    }

    if (isSingleFile && files[0].type !== "link" && onChangePermissions) {
      menuItems.push({
        icon: <LockIcon className="size-icon" />,
        label: t("fileManager.changePermissions"),
        action: () => onChangePermissions(files[0]),
      });
    }

    if (isSingleFile && onProperties) {
      menuItems.push({
        icon: <InfoIcon className="size-icon" />,
        label: t("fileManager.properties"),
        action: () => onProperties(files[0]),
      });
    }

    if ((isSingleFile && onProperties) || onDelete) {
      menuItems.push({ separator: true } as MenuItem);
    }

    if (onDelete) {
      menuItems.push({
        icon: <TrashIcon className="size-icon" />,
        label: isMultipleFiles
          ? t("fileManager.deleteFiles", { count: files.length })
          : t("fileManager.delete"),
        action: () => onDelete(files),
        shortcut: "Delete",
        danger: true,
      });
    }
  } else {
    if (onOpenTerminal && currentPath) {
      menuItems.push({
        icon: <TerminalIcon className="size-icon" />,
        label: t("fileManager.openTerminalHere"),
        action: () => onOpenTerminal(currentPath),
        shortcut: "Ctrl+Shift+T",
      });
    }

    if (onUpload) {
      menuItems.push({
        icon: <UploadIcon className="size-icon" />,
        label: t("fileManager.uploadFile"),
        action: onUpload,
        shortcut: "Ctrl+U",
      });
    }

    if ((onOpenTerminal && currentPath) || onUpload) {
      menuItems.push({ separator: true } as MenuItem);
    }

    if (onNewFolder) {
      menuItems.push({
        icon: <FileDirectoryIcon className="size-icon" />,
        label: t("fileManager.newFolder"),
        action: onNewFolder,
        shortcut: "Ctrl+Shift+N",
      });
    }

    if (onNewFile) {
      menuItems.push({
        icon: <FileAddedIcon className="size-icon" />,
        label: t("fileManager.newFile"),
        action: onNewFile,
        shortcut: "Ctrl+N",
      });
    }

    if (onCreateLink) {
      menuItems.push({
        icon: <FileSymlinkFileIcon className="size-icon" />,
        label: t("fileManager.links.new"),
        action: () => onCreateLink(),
      });
    }

    if (onNewFolder || onNewFile || onCreateLink) {
      menuItems.push({ separator: true } as MenuItem);
    }

    if (onRefresh) {
      menuItems.push({
        icon: <SyncIcon className="size-icon" />,
        label: t("fileManager.refresh"),
        action: onRefresh,
        shortcut: "Ctrl+Y",
      });
    }

    if (hasClipboard && onPaste) {
      menuItems.push({
        icon: <PasteIcon className="size-icon" />,
        label: t("fileManager.paste"),
        action: onPaste,
        shortcut: "Ctrl+V",
      });
    }

    if (onCopyFolderLink && currentPath) {
      menuItems.push({ separator: true } as MenuItem);
      menuItems.push({
        icon: <LinkIcon className="size-icon" />,
        label: t("fileManager.copyCurrentFolderLink"),
        action: () => onCopyFolderLink(currentPath),
      });
    }
  }

  const filteredMenuItems = menuItems.filter((item, index) => {
    if (!item.separator) return true;

    const prevItem = index > 0 ? menuItems[index - 1] : null;
    const nextItem = index < menuItems.length - 1 ? menuItems[index + 1] : null;

    if (prevItem?.separator || nextItem?.separator) {
      return false;
    }

    return true;
  });

  const finalMenuItems = filteredMenuItems.filter((item, index) => {
    if (!item.separator) return true;
    return index > 0 && index < filteredMenuItems.length - 1;
  });

  return (
    <PointMenu x={x} y={y} onClose={onClose}>
      {finalMenuItems.map((item, index) =>
        item.separator ? (
          <DropdownMenuSeparator key={index} />
        ) : (
          <DropdownMenuItem
            key={item.label}
            disabled={item.disabled}
            variant={item.danger ? "danger" : "default"}
            onSelect={item.action}
          >
            {item.icon}
            {item.label}
            {item.shortcut && (
              <DropdownMenuShortcut>{item.shortcut}</DropdownMenuShortcut>
            )}
          </DropdownMenuItem>
        ),
      )}
    </PointMenu>
  );
}
