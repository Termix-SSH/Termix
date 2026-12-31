/**
 * Browser keys the old Host and Original layouts kept for folder state and
 * tree width, carried into the one shell once. The old keys stay.
 */
const DONE_KEY = "termix_retiredLayoutsCarried";
const OPEN_FOLDERS = "hostOpenFolders";
const SIDEBAR_WIDTH = "termix_sidebarWidth";
const PENDING_COLLAPSED = "termix_pendingCollapsedFolders";
const HOST_EXPANDED = "host-layout.expanded"; // plugin-id-ok: retired layout key to carry over
const HOST_WIDTH = "host-layout.treeWidth"; // plugin-id-ok: retired layout key to carry over
const ORIGINAL_COLLAPSED = "original-layout.collapsedFolders"; // plugin-id-ok: retired layout key to carry over

function readList(storage: Storage, key: string): string[] | null {
  try {
    const raw: unknown = JSON.parse(storage.getItem(key) ?? "null");
    return Array.isArray(raw)
      ? raw.filter((v): v is string => typeof v === "string")
      : null;
  } catch {
    return null;
  }
}

export function carryOverLayoutStorage(storage: Storage = localStorage): void {
  try {
    if (storage.getItem(DONE_KEY)) return;
    storage.setItem(DONE_KEY, "1");

    if (storage.getItem(OPEN_FOLDERS) === null) {
      const expanded = readList(storage, HOST_EXPANDED);
      const collapsed = readList(storage, ORIGINAL_COLLAPSED);
      if (expanded) {
        const folders = expanded
          .filter((key) => key.startsWith("folder:"))
          .map((key) => key.slice("folder:".length));
        storage.setItem(OPEN_FOLDERS, JSON.stringify(folders));
      } else if (collapsed) {
        // Original showed folders open unless closed; the folder list is only
        // known once the host tree loads.
        storage.setItem(PENDING_COLLAPSED, JSON.stringify(collapsed));
      }
    }

    const width = Number(storage.getItem(HOST_WIDTH));
    if (storage.getItem(SIDEBAR_WIDTH) === null && width >= 160) {
      storage.setItem(SIDEBAR_WIDTH, String(Math.round(width)));
    }
  } catch {
    // Storage off: the shell starts with its defaults.
  }
}

/**
 * Once the folders are known, the open set for someone who came from the
 * Original layout: every folder they had not closed. Null when nothing waits.
 */
export function openFoldersFromOriginal(
  allPaths: string[],
  storage: Storage = localStorage,
): Set<string> | null {
  try {
    const collapsed = readList(storage, PENDING_COLLAPSED);
    if (!collapsed || allPaths.length === 0) return null;
    storage.removeItem(PENDING_COLLAPSED);
    const closed = new Set(collapsed);
    const open = new Set(allPaths.filter((path) => !closed.has(path)));
    storage.setItem(OPEN_FOLDERS, JSON.stringify([...open]));
    return open;
  } catch {
    return null;
  }
}
