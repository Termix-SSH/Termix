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
import { isElectron } from "@/lib/electron";
import type { FileItem } from "./host-types";

/** What the menu can do. An entry shows only when its action is given. */
export interface FileMenuActions {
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

export interface MenuEntry {
  icon: React.ReactNode;
  label: string;
  action: () => void;
  shortcut?: string;
  disabled?: boolean;
  danger?: boolean;
}

type Translate = (key: string, options?: Record<string, unknown>) => string;

interface Context {
  t: Translate;
  actions: FileMenuActions;
}

interface Selection extends Context {
  files: FileItem[];
  /** The one file or folder picked, if there is just one. */
  single: FileItem | undefined;
}

const ARCHIVE = /\.(zip|tar|tgz|tbz2|gz|bz2|xz|7z|rar)$/i;

const icon = (Icon: typeof EyeIcon) => <Icon className="size-icon" />;

/** A list of one, or none when the action isn't possible here. */
const when = (possible: unknown, entry: () => MenuEntry): MenuEntry[] =>
  possible ? [entry()] : [];

const folderOf = (path: string) =>
  path.substring(0, path.lastIndexOf("/")) || "/";

/** Open a terminal there, or run the program. */
function openEntries({ t, actions, files, single }: Selection): MenuEntry[] {
  const { onOpenTerminal, onRunExecutable } = actions;
  const first = files[0];
  const folder = first.type === "directory";
  return [
    ...when(onOpenTerminal, () => ({
      icon: icon(TerminalIcon),
      label: folder
        ? t("fileManager.openTerminalInFolder")
        : t("fileManager.openTerminalInFileLocation"),
      action: () =>
        onOpenTerminal!(single && folder ? single.path : folderOf(first.path)),
    })),
    ...when(
      onRunExecutable && single?.type === "file" && single.executable,
      () => ({
        icon: icon(PlayIcon),
        label: t("fileManager.run"),
        action: () => onRunExecutable!(first),
      }),
    ),
  ];
}

/** Look at a file. */
function viewEntries({ t, actions, files, single }: Selection): MenuEntry[] {
  const { onPreview, onFollow, onOpenHex, onOpenExternally } = actions;
  const anyFile = files.some((file) => file.type === "file");
  const oneFile = single?.type === "file";
  return [
    ...when(onPreview && anyFile, () => ({
      icon: icon(EyeIcon),
      label: t("fileManager.preview"),
      action: () => onPreview!(files[0]),
      disabled: !oneFile,
    })),
    ...when(onFollow && oneFile, () => ({
      icon: icon(ArrowDownIcon),
      label: t("fileManager.follow.follow"),
      action: () => onFollow!(files[0]),
    })),
    ...when(onOpenHex && oneFile, () => ({
      icon: icon(FileBinaryIcon),
      label: t("fileManager.openAsHex"),
      action: () => onOpenHex!(files[0]),
    })),
    ...when(onOpenExternally && anyFile, () => ({
      icon: icon(LinkExternalIcon),
      label: t("fileManager.openExternalEditor"),
      action: () => onOpenExternally!(files[0]),
      disabled: !oneFile,
    })),
  ];
}

function downloadLabel({ t, actions, files }: Selection): string {
  const folders =
    actions.canDownloadFolders &&
    files.some((file) => file.type === "directory");
  if (folders) {
    return actions.downloadFoldersToLocalPane
      ? t("fileManager.downloadToLocalFolder")
      : t("fileManager.downloadFolderAsArchive");
  }
  return files.length > 1
    ? t("fileManager.downloadFiles", { count: files.length })
    : t("fileManager.downloadFile");
}

/** To this computer, the other SFTP side or another host. */
function transferEntries(selection: Selection): MenuEntry[] {
  const { t, actions, files, single } = selection;
  const { onDownload, onTransferToHost, peer, canDownloadFolders } = actions;
  const downloadable = files.some(
    (file) =>
      file.type === "file" || (canDownloadFolders && file.type === "directory"),
  );
  const toHost = (move: boolean): string => {
    const verb = move ? "move" : "copy";
    if (files.length > 1) {
      return t(`transfer.${verb}ItemsToHost`, { count: files.length });
    }
    return single?.type === "directory"
      ? t(`transfer.${verb}FolderToHost`)
      : t(`transfer.${verb}ToHost`);
  };
  const send = peer?.peerName ? peer.onSend : undefined;
  return [
    ...when(onDownload && downloadable, () => ({
      icon: icon(DownloadIcon),
      label: downloadLabel(selection),
      action: () => onDownload!(files),
      shortcut: "Ctrl+D",
    })),
    ...[false, true].flatMap((move) =>
      when(send, () => ({
        icon: icon(ArrowRightIcon),
        label: move
          ? t("sftpTransfer.moveTo", { name: peer!.peerName })
          : t("sftpTransfer.copyTo", { name: peer!.peerName }),
        action: () => send!(files, move),
      })),
    ),
    ...[false, true].flatMap((move) =>
      when(onTransferToHost, () => ({
        icon: icon(ArrowSwitchIcon),
        label: toHost(move),
        action: () => onTransferToHost!(files, move),
      })),
    ),
  ];
}

function archiveEntries({ t, actions, files, single }: Selection): MenuEntry[] {
  const { onExtractArchive, onCompress } = actions;
  return [
    ...when(
      onExtractArchive && single?.type === "file" && ARCHIVE.test(single.name),
      () => ({
        icon: icon(FileZipIcon),
        label: t("fileManager.extractArchive"),
        action: () => onExtractArchive!(files[0]),
      }),
    ),
    ...when(onCompress, () => ({
      icon: icon(FileZipIcon),
      label:
        files.length > 1
          ? t("fileManager.compressFiles")
          : t("fileManager.compressFile"),
      action: () => onCompress!(files),
    })),
  ];
}

/** Pins, shortcuts and a link back to the folder. */
function bookmarkEntries({ t, actions, single }: Selection): MenuEntry[] {
  if (!single) return [];
  const { onPinFile, onUnpinFile, onAddShortcut, onCopyFolderLink } = actions;
  const folder = single.type === "directory";
  const pinned = actions.isPinned?.(single) ?? false;
  return [
    ...when(pinned && onUnpinFile, () => ({
      icon: <StarIcon className="size-icon fill-accent text-accent" />,
      label: folder ? t("fileManager.unpinFolder") : t("fileManager.unpinFile"),
      action: () => onUnpinFile!(single),
    })),
    ...when(!pinned && onPinFile, () => ({
      icon: icon(StarIcon),
      label: folder ? t("fileManager.pinFolder") : t("fileManager.pinFile"),
      action: () => onPinFile!(single),
    })),
    ...when(folder && onAddShortcut, () => ({
      icon: icon(BookmarkIcon),
      label: t("fileManager.addToShortcuts"),
      action: () => onAddShortcut!(single.path),
    })),
    ...when(folder && onCopyFolderLink, () => ({
      icon: icon(LinkIcon),
      label: t("fileManager.copyFolderLink"),
      action: () => onCopyFolderLink!(single.path),
    })),
  ];
}

/** Rename, copy, cut and copy the path. */
function editEntries({ t, actions, files, single }: Selection): MenuEntry[] {
  const { onRename, onCopy, onCut, onCopyPath } = actions;
  const many = files.length > 1;
  const count = { count: files.length };
  return [
    ...when(onRename && single, () => ({
      icon: icon(PencilIcon),
      label: t("fileManager.rename"),
      action: () => onRename!(files[0]),
      shortcut: "F2",
    })),
    ...when(onCopy, () => ({
      icon: icon(CopyIcon),
      label: many ? t("fileManager.copyFiles", count) : t("fileManager.copy"),
      action: () => onCopy!(files),
      shortcut: "Ctrl+C",
    })),
    ...when(onCut, () => ({
      icon: icon(DiffIcon),
      label: many ? t("fileManager.cutFiles", count) : t("fileManager.cut"),
      action: () => onCut!(files),
      shortcut: "Ctrl+X",
    })),
    ...when(onCopyPath, () => ({
      icon: icon(PasteIcon),
      label: many ? t("fileManager.copyPaths") : t("fileManager.copyPath"),
      action: () => onCopyPath!(files),
    })),
  ];
}

/** Links, permissions and properties of one item. */
function permissionEntries({ t, actions, single }: Selection): MenuEntry[] {
  if (!single) return [];
  const { onEditLink, onCreateLink, onChangePermissions, onProperties } =
    actions;
  const link = single.type === "link";
  return [
    ...when(link && onEditLink, () => ({
      icon: icon(LinkIcon),
      label: t("fileManager.links.edit"),
      action: () => onEditLink!(single),
    })),
    ...when(onCreateLink, () => ({
      icon: icon(FileSymlinkFileIcon),
      label: t("fileManager.links.createTo"),
      action: () => onCreateLink!(single),
    })),
    ...when(!link && onChangePermissions, () => ({
      icon: icon(LockIcon),
      label: t("fileManager.changePermissions"),
      action: () => onChangePermissions!(single),
    })),
    ...when(onProperties, () => ({
      icon: icon(InfoIcon),
      label: t("fileManager.properties"),
      action: () => onProperties!(single),
    })),
  ];
}

function deleteEntries({ t, actions, files }: Selection): MenuEntry[] {
  const { onDelete } = actions;
  return when(onDelete, () => ({
    icon: icon(TrashIcon),
    label:
      files.length > 1
        ? t("fileManager.deleteFiles", { count: files.length })
        : t("fileManager.delete"),
    action: () => onDelete!(files),
    shortcut: "Delete",
    danger: true,
  }));
}

/** The menu on picked files, as groups with a line between them. */
export function selectionMenu(
  t: Translate,
  actions: FileMenuActions,
  files: FileItem[],
): MenuEntry[][] {
  const selection: Selection = {
    t,
    actions,
    files,
    single: files.length === 1 ? files[0] : undefined,
  };
  return [
    openEntries(selection),
    [
      ...viewEntries(selection),
      ...transferEntries(selection),
      ...archiveEntries(selection),
      ...bookmarkEntries(selection),
    ],
    editEntries(selection),
    permissionEntries(selection),
    deleteEntries(selection),
  ];
}

/** The menu on the folder's own background. */
export function folderMenu({ t, actions }: Context): MenuEntry[][] {
  const {
    currentPath,
    onOpenTerminal,
    onUpload,
    onNewFolder,
    onNewFile,
    onCreateLink,
    onRefresh,
    onPaste,
    onCopyFolderLink,
  } = actions;
  // A browser keeps Ctrl+N for its own windows.
  const desktop = isElectron();
  return [
    [
      ...when(onOpenTerminal && currentPath, () => ({
        icon: icon(TerminalIcon),
        label: t("fileManager.openTerminalHere"),
        action: () => onOpenTerminal!(currentPath!),
      })),
      ...when(onUpload, () => ({
        icon: icon(UploadIcon),
        label: t("fileManager.uploadFile"),
        action: onUpload!,
        shortcut: "Ctrl+U",
      })),
    ],
    [
      ...when(onNewFolder, () => ({
        icon: icon(FileDirectoryIcon),
        label: t("fileManager.newFolder"),
        action: onNewFolder!,
        shortcut: desktop ? "Ctrl+Shift+N" : undefined,
      })),
      ...when(onNewFile, () => ({
        icon: icon(FileAddedIcon),
        label: t("fileManager.newFile"),
        action: onNewFile!,
        shortcut: desktop ? "Ctrl+N" : undefined,
      })),
      ...when(onCreateLink, () => ({
        icon: icon(FileSymlinkFileIcon),
        label: t("fileManager.links.new"),
        action: () => onCreateLink!(),
      })),
    ],
    [
      ...when(onRefresh, () => ({
        icon: icon(SyncIcon),
        label: t("fileManager.refresh"),
        action: onRefresh!,
        shortcut: "Ctrl+Y",
      })),
      ...when(actions.hasClipboard && onPaste, () => ({
        icon: icon(PasteIcon),
        label: t("fileManager.paste"),
        action: onPaste!,
        shortcut: "Ctrl+V",
      })),
    ],
    when(onCopyFolderLink && currentPath, () => ({
      icon: icon(LinkIcon),
      label: t("fileManager.copyCurrentFolderLink"),
      action: () => onCopyFolderLink!(currentPath!),
    })),
  ];
}
