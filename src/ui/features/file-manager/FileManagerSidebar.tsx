import { useTranslation } from "@/app-api";
import { DropdownMenuItem } from "@/components/dropdown-menu";
import { PointMenu } from "@/components/point-menu";
import { useConfirm } from "@/components/surface/surface-hooks";
import {
  HomeIcon,
  FileDirectoryIcon,
  FileIcon,
  PinIcon,
  TrashIcon,
} from "@/components/icons";
import { Pane } from "@/components/pane";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import {
  getFolderShortcuts,
  getPinnedFiles,
  getRecentFiles,
  removeFolderShortcut,
  removePinnedFile,
  removeRecentFile,
} from "./api/file-manager-data-api";
import { listSSHFiles, resolveSSHPath } from "./api/ssh-file-operations-api";
import FolderTree from "./components/FolderTree";
import { mountForPath, type DiskFilesystem } from "./disk-info";
import { isFolderLike } from "./file-list";
import type { SSHHost } from "./host-types";

function isBookmark(item: SidebarItem): boolean {
  return (
    item.type === "recent" || item.type === "pinned" || item.type === "shortcut"
  );
}

export interface SidebarItem {
  id: string;
  name: string;
  path: string;
  type: "recent" | "pinned" | "shortcut" | "folder";
  lastAccessed?: string;
  isExpanded?: boolean;
  children?: SidebarItem[];
}

interface FileManagerSidebarProps {
  onTogglePin?: (item: SidebarItem, pinned: boolean) => void;
  density?: "comfortable" | "compact";
  currentHost: SSHHost;
  currentPath: string;
  onPathChange: (path: string) => void;
  onFileOpen?: (file: SidebarItem) => void;
  /** Full file-manager context menu (same as main grid). */
  onItemContextMenu?: (event: React.MouseEvent, item: SidebarItem) => void;
  sshSessionId?: string;
  refreshTrigger?: number;
  onOpenTrash?: () => void;
  diskInfo?: {
    usedHuman: string;
    totalHuman: string;
    percent: number;
    mount?: string | null;
    filesystems?: DiskFilesystem[];
  };
}

import { StorageMeter } from "./StorageMeter";

import { kit } from "@/components/kit-looks";
const placeRow = `group flex h-row w-full cursor-default items-center gap-2 px-2 text-start text-normal text-fg outline-none pointer-coarse:min-h-touch data-selected:text-selected-fg ${kit.hover} ${kit.focusHover} ${kit.dataSelected}`;
const placeIcon =
  "size-icon shrink-0 text-fg-dim group-data-selected:text-selected-fg";
const sectionTitle = "px-2 pb-1 pt-3 text-small font-strong text-fg-dim";
export function FileManagerSidebar({
  density = "comfortable",
  currentHost,
  currentPath,
  onPathChange,
  onFileOpen,
  onItemContextMenu,
  onTogglePin,
  sshSessionId,
  refreshTrigger,
  onOpenTrash,
  diskInfo,
}: FileManagerSidebarProps) {
  const { t } = useTranslation();
  const confirm = useConfirm();

  const [homePath, setHomePath] = useState("~");
  useEffect(() => {
    let current = true;
    setHomePath("~");
    if (sshSessionId)
      void resolveSSHPath(sshSessionId, "~").then((path) => {
        if (current) setHomePath(path);
      });
    return () => {
      current = false;
    };
  }, [sshSessionId]);
  const [recentItems, setRecentItems] = useState<SidebarItem[]>([]);
  const [pinnedItems, setPinnedItems] = useState<SidebarItem[]>([]);
  const [shortcuts, setShortcuts] = useState<SidebarItem[]>([]);

  const [directoryTree, setDirectoryTree] = useState<SidebarItem[]>([]);

  const [selectedMount, setSelectedMount] = useState<string | null>(null);

  /**
   * Tracks which folder paths have already been lazy-loaded so we don't
   * re-fetch on every re-selection / collapse-reopen.
   */
  const loadedFoldersRef = useRef<Set<string>>(new Set(["/"]));
  // Folders the tree sync asked for once, so a failed one is not retried.
  const syncLoadsRef = useRef<Set<string>>(new Set());
  // Listings and retries for an older session, or a closed pane, are dropped.
  const liveSession = useRef<string | undefined>(undefined);
  useEffect(() => {
    liveSession.current = sshSessionId;
    return () => {
      liveSession.current = undefined;
    };
  }, [sshSessionId]);

  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    isVisible: boolean;
    item: SidebarItem | null;
  }>({
    x: 0,
    y: 0,
    isVisible: false,
    item: null,
  });

  const loadQuickAccessData = useCallback(async () => {
    if (!currentHost?.id) return;

    try {
      const recentData = await getRecentFiles(currentHost.id);
      const recentItems = recentData.slice(0, 5).map((item) => ({
        id: `recent-${item.id}`,
        name: item.name,
        path: item.path,
        type: "recent" as const,
        lastAccessed: item.lastOpened,
      }));
      setRecentItems(recentItems);

      const pinnedData = await getPinnedFiles(currentHost.id);
      const pinnedItems = pinnedData.map((item) => ({
        id: `pinned-${item.id}`,
        name: item.name,
        path: item.path,
        type: "pinned" as const,
      }));
      setPinnedItems(pinnedItems);

      const shortcutData = await getFolderShortcuts(currentHost.id);
      const shortcutItems = shortcutData.map((item) => ({
        id: `shortcut-${item.id}`,
        name: item.name,
        path: item.path,
        type: "shortcut" as const,
      }));
      setShortcuts(shortcutItems);
    } catch (error) {
      console.error("Failed to load quick access data:", error);
      setRecentItems([]);
      setPinnedItems([]);
      setShortcuts([]);
    }
  }, [currentHost?.id]);

  const loadDirectoryTree = useCallback(
    async (attempt = 0) => {
      if (!sshSessionId) return;

      try {
        const response = await listSSHFiles(sshSessionId, "/");
        if (liveSession.current !== sshSessionId) return;
        const rootFiles = response.files || [];
        const rootFolders = rootFiles
          .filter((item) => isFolderLike(item))
          .sort((a, b) =>
            a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
          );

        const rootTreeItems = rootFolders.map((folder) => ({
          id: `folder-${folder.path}`,
          name: folder.name,
          path: folder.path,
          type: "folder" as const,
          isExpanded: false,
          children: [],
        }));

        setDirectoryTree([
          {
            id: "root",
            name: "/",
            path: "/",
            type: "folder" as const,
            isExpanded: true,
            children: rootTreeItems,
          },
        ]);
      } catch (error: unknown) {
        if (liveSession.current !== sshSessionId) return;
        const status =
          (error as { status?: number })?.status ||
          (error as { response?: { status?: number } })?.response?.status;
        if (status === 409 && attempt < 3) {
          // Another request was already listing "/", retry after a short delay
          setTimeout(() => loadDirectoryTree(attempt + 1), 600);
          return;
        }
        console.error("Failed to load directory tree:", error);
        setDirectoryTree([
          {
            id: "root",
            name: "/",
            path: "/",
            type: "folder" as const,
            isExpanded: false,
            children: [],
          },
        ]);
      }
    },
    [sshSessionId],
  );

  /**
   * Lazily fetches subdirectory contents and patches them into the tree state.
   * Called the first time a folder is expanded via FolderTree's onSelect.
   */
  const loadSubdirectory = useCallback(
    async (
      folderId: string,
      folderPath: string,
      attempt = 0,
    ): Promise<boolean> => {
      if (!sshSessionId || liveSession.current !== sshSessionId) return false;

      try {
        const subResponse = await listSSHFiles(sshSessionId, folderPath);
        if (liveSession.current !== sshSessionId) return false;
        const subFiles = subResponse.files || [];
        const subFolders = subFiles
          .filter((item) => isFolderLike(item))
          .sort((a, b) =>
            a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
          );

        const subTreeItems = subFolders.map((folder) => ({
          id: `folder-${folder.path}`,
          name: folder.name,
          path: folder.path,
          type: "folder" as const,
          isExpanded: false,
          children: [],
        }));

        setDirectoryTree((prevTree) => {
          const updateChildren = (items: SidebarItem[]): SidebarItem[] =>
            items.map((item) => {
              if (item.id === folderId || item.path === folderPath) {
                // Keep folders already loaded, with their own children.
                const known = new Map(
                  (item.children ?? []).map((child) => [child.path, child]),
                );
                return {
                  ...item,
                  children: subTreeItems.map(
                    (next) => known.get(next.path) ?? next,
                  ),
                };
              }
              if (item.children) {
                return { ...item, children: updateChildren(item.children) };
              }
              return item;
            });
          return updateChildren(prevTree);
        });
        loadedFoldersRef.current.add(folderPath);
        return true;
      } catch (error: unknown) {
        const status =
          (error as { status?: number })?.status ||
          (error as { response?: { status?: number } })?.response?.status;
        if (status === 409 && attempt < 5) {
          // Another request was listing this path, retry after the lock clears
          setTimeout(
            () => void loadSubdirectory(folderId, folderPath, attempt + 1),
            600,
          );
          return false;
        }
        loadedFoldersRef.current.delete(folderPath);
        console.error("Failed to load subdirectory:", error);
        return false;
      }
    },
    [sshSessionId],
  );

  useEffect(() => {
    loadQuickAccessData();
  }, [loadQuickAccessData, refreshTrigger]);

  // Something changed on the host (delete, rename, new folder): list the
  // folders the tree has open again, so it shows what is there now.
  const lastRefresh = useRef(refreshTrigger);
  useEffect(() => {
    if (lastRefresh.current === refreshTrigger) return;
    lastRefresh.current = refreshTrigger;
    for (const path of [...loadedFoldersRef.current])
      void loadSubdirectory("", path);
  }, [refreshTrigger, loadSubdirectory]);

  useEffect(() => {
    if (sshSessionId) {
      loadedFoldersRef.current = new Set(["/"]);
      syncLoadsRef.current = new Set();
      loadDirectoryTree();
    }
  }, [loadDirectoryTree, sshSessionId]);

  // When currentPath changes externally (grid navigation), ensure the parent
  // directory is loaded in the tree so the selection highlight can appear.
  useEffect(() => {
    if (!sshSessionId || currentPath === "/") return;

    const findByPath = (
      items: SidebarItem[],
      path: string,
    ): SidebarItem | null => {
      for (const item of items) {
        if (item.path === path) return item;
        if (item.children) {
          const found = findByPath(item.children, path);
          if (found) return found;
        }
      }
      return null;
    };

    // Load the first folder on the way down that is not loaded yet. Each load
    // changes the tree and runs this again, so a deep jump (a link, a typed
    // path) fills in every level until the current folder shows.
    const parts = currentPath.split("/").filter(Boolean);
    for (let depth = 0; depth < parts.length; depth++) {
      const path = depth === 0 ? "/" : `/${parts.slice(0, depth).join("/")}`;
      if (loadedFoldersRef.current.has(path)) continue;
      const folder = findByPath(directoryTree, path);
      if (folder && !syncLoadsRef.current.has(path)) {
        syncLoadsRef.current.add(path);
        void loadSubdirectory(folder.id, folder.path);
      }
      break;
    }
  }, [currentPath, directoryTree, loadSubdirectory, sshSessionId]);

  const handleRemoveRecentFile = async (item: SidebarItem) => {
    if (!currentHost?.id) return;
    try {
      await removeRecentFile(currentHost.id, item.path);
      loadQuickAccessData();
      toast.success(
        t("fileManager.removedFromRecentFiles", { name: item.name }),
      );
    } catch {
      toast.error(t("fileManager.removeFailed"));
    }
  };

  const handleUnpinFile = async (item: SidebarItem) => {
    if (!currentHost?.id) return;
    try {
      await removePinnedFile(currentHost.id, item.path);
      loadQuickAccessData();
      toast.success(t("fileManager.unpinnedSuccessfully", { name: item.name }));
    } catch {
      toast.error(t("fileManager.unpinFailed"));
    }
  };

  const handleRemoveShortcut = async (item: SidebarItem) => {
    if (!currentHost?.id) return;
    const ok = await confirm({
      title: t("fileManager.removeShortcutConfirm", { name: item.name }),
      confirmLabel: t("common.remove"),
    });
    if (!ok) return;
    try {
      await removeFolderShortcut(currentHost.id, item.path);
      loadQuickAccessData();
      toast.success(t("fileManager.removedShortcut", { name: item.name }));
    } catch {
      toast.error(t("fileManager.removeShortcutFailed"));
    }
  };

  const handleClearAllRecent = async () => {
    if (!currentHost?.id || recentItems.length === 0) return;
    const ok = await confirm({
      title: t("fileManager.clearRecentConfirm"),
      confirmLabel: t("common.clear"),
    });
    if (!ok) return;
    try {
      // The list comes a page at a time and only a few rows of it show.
      for (let page = 0; page < 25; page++) {
        const files = await getRecentFiles(currentHost.id);
        if (files.length === 0) break;
        await Promise.all(
          files.map((file) => removeRecentFile(currentHost.id, file.path)),
        );
      }
      loadQuickAccessData();
      toast.success(t("fileManager.clearedAllRecentFiles"));
    } catch {
      toast.error(t("fileManager.clearFailed"));
    }
  };

  const handleQuickAccessClick = (item: SidebarItem) => {
    if (item.type === "recent" || item.type === "pinned") {
      if (onFileOpen) {
        onFileOpen(item);
      } else {
        const directory =
          item.path.substring(0, item.path.lastIndexOf("/")) || "/";
        onPathChange(directory);
      }
    } else if (item.type === "shortcut") {
      onPathChange(item.path);
    }
  };

  /**
   * Called by FolderTree whenever the user selects (clicks) a tree item.
   * We navigate to the folder and lazily load children on first visit.
   */
  const handleDirectorySelect = useCallback(
    async (id: string) => {
      // Walk the tree to find the item by id
      const findItem = (items: SidebarItem[]): SidebarItem | null => {
        for (const item of items) {
          if (item.id === id) return item;
          if (item.children) {
            const found = findItem(item.children);
            if (found) return found;
          }
        }
        return null;
      };

      const item = findItem(directoryTree);
      if (!item) return;

      // Navigate to path
      onPathChange(item.path);

      // Lazy-load children the first time this folder is expanded
      if (
        sshSessionId &&
        item.path !== "/" &&
        !loadedFoldersRef.current.has(item.path)
      ) {
        await loadSubdirectory(id, item.path);
      }
    },
    [directoryTree, onPathChange, sshSessionId, loadSubdirectory],
  );

  const findTreeItemById = useCallback(
    (items: SidebarItem[], id: string): SidebarItem | null => {
      for (const item of items) {
        if (item.id === id) return item;
        if (item.children) {
          const found = findTreeItemById(item.children, id);
          if (found) return found;
        }
      }
      return null;
    },
    [],
  );

  const handleTreeExpand = (id: string) => {
    const item = findTreeItemById(directoryTree, id);
    if (item && !loadedFoldersRef.current.has(item.path))
      void loadSubdirectory(id, item.path);
  };

  const handleItemContextMenu = (e: React.MouseEvent, item: SidebarItem) => {
    e.preventDefault();
    e.stopPropagation();
    // Recent, pinned and shortcut rows are bookmarks: their menu removes the
    // bookmark. Only real tree rows get the full file menu, where Delete
    // deletes the file itself.
    if (onItemContextMenu && !isBookmark(item)) {
      onItemContextMenu(e, item);
      return;
    }
    setContextMenu({ x: e.clientX, y: e.clientY, isVisible: true, item });
  };

  const handleTreeContextMenu = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    const row = target.closest<HTMLElement>("[data-id]");
    if (!row) return;
    const id = row.getAttribute("data-id");
    if (!id) return;
    const item = findTreeItemById(directoryTree, id);
    if (!item || item.type !== "folder") return;
    handleItemContextMenu(e, item);
  };

  const closeContextMenu = () => {
    setContextMenu((prev) => ({ ...prev, isVisible: false, item: null }));
  };

  const { selectedTreeId, ancestorIds } = useMemo(() => {
    if (currentPath === "/")
      return { selectedTreeId: "root", ancestorIds: new Set<string>() };

    const ancestors: string[] = [];
    const findByPath = (
      items: SidebarItem[],
      path: string[],
    ): string | null => {
      for (const item of items) {
        if (item.path === currentPath) {
          ancestors.push(...path, "root");
          return item.id;
        }
        if (item.children) {
          const found = findByPath(item.children, [...path, item.id]);
          if (found) return found;
        }
      }
      return null;
    };

    const id = findByPath(directoryTree, []);
    return { selectedTreeId: id, ancestorIds: new Set(ancestors) };
  }, [currentPath, directoryTree]);

  /**
   * Recursively renders directory tree items using FolderTree.Item + Content.
   *
   * FolderTree.Item detects "has children" via React.Children.count > 0.
   * By always wrapping children in <FolderTree.Content> (even when the
   * children array is empty), every directory shows the expand chevron.
   * FolderTree.Content internally shows nothing when its own children are
   * absent, so an unloaded folder simply expands to an empty state while
   * the async fetch fills it in.
   */
  const renderFolderTreeItem = (item: SidebarItem): React.ReactNode => (
    <FolderTree.Item
      key={item.id}
      id={item.id}
      label={item.name}
      className={density === "compact" ? "py-0" : undefined}
    >
      <FolderTree.Content>
        {item.children?.map((child) => renderFolderTreeItem(child))}
      </FolderTree.Content>
    </FolderTree.Item>
  );

  const renderQuickAccessItem = (item: SidebarItem, icon: React.ReactNode) => {
    const dirPath =
      item.type === "shortcut"
        ? item.path
        : item.path.substring(0, item.path.lastIndexOf("/")) || "/";
    const isActive = item.type === "shortcut" && currentPath === dirPath;

    return (
      <button
        key={item.id}
        data-selected={isActive || undefined}
        className={placeRow}
        onClick={() => handleQuickAccessClick(item)}
        onContextMenu={(e) => handleItemContextMenu(e, item)}
        title={item.path}
      >
        {icon}
        <span className="min-w-0 flex-1 truncate">{item.name}</span>
        {item.type !== "shortcut" && (
          <span className="min-w-0 max-w-1/2 truncate text-small text-fg-dim group-data-selected:text-selected-fg">
            {dirPath.split("/").pop() || "/"}
          </span>
        )}
      </button>
    );
  };

  const renderSection = (
    title: string,
    items: SidebarItem[],
    renderItem: (item: SidebarItem) => React.ReactNode,
  ) => {
    if (items.length === 0) return null;
    return (
      <div>
        <div className={sectionTitle}>{title}</div>
        {items.map((item) => renderItem(item))}
      </div>
    );
  };

  const storageFilesystems = diskInfo?.filesystems ?? [];
  const places = [
    { path: "~", label: t("fileManager.home") },
    { path: "/", label: t("fileManager.root") },
    ...storageFilesystems
      .filter((disk) => disk.mount !== "/")
      .map((disk) => ({
        path: disk.mount,
        label: disk.mount.split("/").filter(Boolean).pop() || disk.mount,
      })),
  ];
  const pathFs = mountForPath(storageFilesystems, currentPath);
  const activeStorageMount =
    selectedMount ?? pathFs?.mount ?? diskInfo?.mount ?? null;
  const selectedFs =
    selectedMount !== null
      ? (storageFilesystems.find((fs) => fs.mount === selectedMount) ?? null)
      : pathFs;

  const storage =
    selectedFs && selectedFs.percent !== null
      ? {
          percent: selectedFs.percent,
          usedHuman: selectedFs.usedHuman ?? t("fileManager.notAvailable"),
          totalHuman: selectedFs.totalHuman ?? t("fileManager.notAvailable"),
        }
      : diskInfo && diskInfo.percent !== null
        ? {
            percent: diskInfo.percent,
            usedHuman: diskInfo.usedHuman,
            totalHuman: diskInfo.totalHuman,
          }
        : null;

  return (
    <>
      <div className="flex h-full flex-col overflow-hidden">
        <div className="flex-1 overflow-y-auto thin-scrollbar">
          <nav
            aria-label={t("fileManager.folderShortcuts")}
            className="flex flex-col"
          >
            <div className={sectionTitle}>
              {t("fileManager.folderShortcuts")}
            </div>
            {places.map(({ path, label }) => (
              <button
                key={path}
                type="button"
                data-selected={
                  currentPath === (path === "~" ? homePath : path) || undefined
                }
                className={placeRow}
                onClick={() => onPathChange(path === "~" ? homePath : path)}
              >
                {path === "~" ? (
                  <HomeIcon className={placeIcon} />
                ) : (
                  <FileDirectoryIcon className={placeIcon} />
                )}
                <span className="min-w-0 flex-1 truncate">{label}</span>
                {path !== "~" && (
                  <span className="max-w-1/2 truncate text-small text-fg-dim group-data-selected:text-selected-fg">
                    {path}
                  </span>
                )}
              </button>
            ))}
            {shortcuts.map((item) =>
              renderQuickAccessItem(
                item,
                <FileDirectoryIcon className={placeIcon} />,
              ),
            )}
          </nav>
          {renderSection(t("fileManager.recent"), recentItems, (item) =>
            renderQuickAccessItem(item, <FileIcon className={placeIcon} />),
          )}
          {renderSection(t("fileManager.pinned"), pinnedItems, (item) =>
            renderQuickAccessItem(item, <PinIcon className={placeIcon} />),
          )}

          <div>
            <div className={sectionTitle}>{t("fileManager.directories")}</div>
            <div>
              <div onContextMenu={handleTreeContextMenu}>
                <FolderTree.Root
                  id="sidebar-directory-tree"
                  defaultExpanded={["root"]}
                  selectedId={selectedTreeId}
                  expandedIds={ancestorIds}
                  onSelect={(id) => handleDirectorySelect(id)}
                  onExpand={handleTreeExpand}
                  className="bg-transparent border-0 rounded-none shadow-none"
                >
                  {directoryTree.map((item) => renderFolderTreeItem(item))}
                </FolderTree.Root>
              </div>
            </div>
          </div>

          {/* Storage on mobile, inside the scroll area */}
          {storage && (
            <div className="md:hidden">
              <div className="p-3">
                <StorageMeter
                  storage={storage}
                  filesystems={storageFilesystems}
                  selectedMount={activeStorageMount}
                  onSelectMount={setSelectedMount}
                />
              </div>
            </div>
          )}
        </div>

        {onOpenTrash && (
          <Pane edge="top" className="shrink-0">
            <button type="button" className={placeRow} onClick={onOpenTrash}>
              <TrashIcon className={placeIcon} />
              <span className="min-w-0 flex-1 truncate">
                {t("fileManager.trash")}
              </span>
            </button>
          </Pane>
        )}

        {/* Storage on desktop, at the bottom */}
        {storage && (
          <Pane
            edge="top"
            className="hidden shrink-0 flex-col gap-2 p-3 md:flex"
          >
            <StorageMeter
              storage={storage}
              filesystems={storageFilesystems}
              selectedMount={activeStorageMount}
              onSelectMount={setSelectedMount}
            />
          </Pane>
        )}
      </div>

      {contextMenu.isVisible &&
        contextMenu.item &&
        (() => {
          const item = contextMenu.item;
          const pinned = pinnedItems.some((p) => p.path === item.path);
          return (
            <PointMenu
              x={contextMenu.x}
              y={contextMenu.y}
              onClose={closeContextMenu}
            >
              {(item.type === "recent" || item.type === "pinned") && (
                <>
                  <DropdownMenuItem
                    onSelect={() =>
                      onPathChange(
                        item.path.slice(0, item.path.lastIndexOf("/")) || "/",
                      )
                    }
                  >
                    {t("fileManager.openParentFolder")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() =>
                      onTogglePin
                        ? onTogglePin(item, pinned)
                        : handleUnpinFile(item)
                    }
                    disabled={!onTogglePin && !pinned}
                  >
                    {t(
                      pinned ? "fileManager.unpinFile" : "fileManager.pinFile",
                    )}
                  </DropdownMenuItem>
                </>
              )}
              {item.type === "recent" && (
                <>
                  <DropdownMenuItem
                    onSelect={() => handleRemoveRecentFile(item)}
                  >
                    {t("fileManager.removeFromRecentFiles")}
                  </DropdownMenuItem>
                  {recentItems.length > 1 && (
                    <DropdownMenuItem onSelect={handleClearAllRecent}>
                      {t("fileManager.clearAllRecentFiles")}
                    </DropdownMenuItem>
                  )}
                </>
              )}
              {item.type === "shortcut" && (
                <DropdownMenuItem onSelect={() => handleRemoveShortcut(item)}>
                  {t("fileManager.removeShortcut")}
                </DropdownMenuItem>
              )}
            </PointMenu>
          );
        })()}
    </>
  );
}
