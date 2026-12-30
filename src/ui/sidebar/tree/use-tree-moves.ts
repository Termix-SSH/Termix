import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import {
  renameFolder,
  reorderFolders,
  updateFolderMetadata,
} from "@/api/credentials-api";
import {
  bulkUpdateSSHHosts,
  reorderSSHHosts,
} from "@/api/ssh-host-management-api";
import { canEditHost } from "@/hosts/editor/host-permissions";
import { hostsChanged } from "@/lib/change-events";
import type { Host, HostFolder } from "@/types/ui-types";
import { planReorder, renumberSiblings } from "../reorder-utils";
import {
  emptiedFolders,
  isNestedUnder,
  movableHosts,
  movedFolderPath,
  placementOf,
  withLastHost,
} from "./tree-moves";
import {
  buildReorderRows,
  collectAllFolderPaths,
  collectOrderableRows,
  rowKind,
} from "./visible-rows";

const afterKind = (key: string) => key.slice(key.indexOf(":") + 1);

/** A bulk update answers 200 even when some hosts were refused. */
async function updateHosts(ids: number[], updates: Record<string, unknown>) {
  const result = await bulkUpdateSSHHosts(ids, updates);
  if (result.failed) throw new Error("Some hosts were not updated");
}

/** Saving where hosts and folders were moved to. */
export function useTreeMoves({
  children,
  hostsById,
  allHosts,
}: {
  children: (Host | HostFolder)[];
  hostsById: Map<string, Host>;
  allHosts: Host[];
}) {
  const { t } = useTranslation();
  const mayEdit = (hostId: string) => {
    const host = hostsById.get(hostId);
    return !host || canEditHost(host);
  };
  const failed = (message: string) => {
    toast.error(t(message));
    // Part of it may have been saved.
    hostsChanged.notify();
  };

  const moveHostsToFolder = async (hostIds: string[], folder: string) => {
    const ids = movableHosts(hostsById, hostIds);
    if (ids.length === 0) return;
    // A folder only shows while it has hosts or a saved row of its own, so
    // one that is left empty gets that row first.
    const emptied = emptiedFolders(allHosts, ids, folder);
    try {
      await updateHosts(ids.map(Number), { folder, parentHostId: null });
      await Promise.all(
        // Best effort; at worst the folder is gone from the list.
        emptied.map((path) => updateFolderMetadata(path).catch(() => {})),
      );
      hostsChanged.notify();
      toast.success(
        t("hosts.movedToFolder", {
          count: ids.length,
          folder: folder || t("hosts.folderPickerNone"),
        }),
      );
    } catch {
      failed("hosts.failedToMoveHosts");
    }
  };

  const moveHostsToParent = async (hostIds: string[], parentId: string) => {
    const ids = movableHosts(hostsById, hostIds);
    if (ids.length === 0 || ids.includes(parentId)) return;
    if (isNestedUnder(hostsById, parentId, ids)) {
      toast.error(t("hosts.cannotNestUnderDescendant"));
      return;
    }
    try {
      await updateHosts(ids.map(Number), { parentHostId: Number(parentId) });
      hostsChanged.notify();
      toast.success(
        t("hosts.movedToParent", {
          count: ids.length,
          parent: hostsById.get(parentId)?.name ?? parentId,
        }),
      );
    } catch {
      failed("hosts.failedToMoveHosts");
    }
  };

  /**
   * A host dropped on a folder header has no neighbour, so it goes to the
   * end of that folder. It still gets a sort order: without one it would
   * sort by name among the others that have none.
   */
  const dropHostOnFolder = async (hostId: string, folder: string) => {
    if (folder.startsWith("__group__:")) return;
    if (!mayEdit(hostId)) {
      toast.error(t("hosts.failedToMoveHosts"));
      return;
    }
    try {
      await updateHosts([Number(hostId)], { folder, parentHostId: null });
      await reorderSSHHosts(
        renumberSiblings(withLastHost(allHosts, folder, hostId)).map((row) => ({
          id: Number(row.id),
          sortOrder: row.sortOrder,
        })),
      );
      hostsChanged.notify();
    } catch {
      failed("hosts.failedToMoveHosts");
    }
  };

  /**
   * Puts a row before or after another one among that row's siblings, and
   * moves a host there too when they are under another parent.
   */
  const dropBeside = async (
    draggedKey: string,
    targetKey: string,
    position: "before" | "after",
  ) => {
    const kind = rowKind(draggedKey);
    // The whole tree, not the visible rows: a closed folder shows none of
    // the siblings the position has to be worked out against.
    const rows = buildReorderRows(collectOrderableRows(children)).filter(
      (row) => rowKind(row.key) === kind,
    );
    const plan = planReorder(rows, draggedKey, targetKey, position);
    if (!plan) return;
    const sorted = plan.positions.map(({ key, sortOrder }) => ({
      key: afterKind(key),
      sortOrder,
    }));
    try {
      if (kind !== "host") {
        await reorderFolders(
          sorted.map(({ key, sortOrder }) => ({ name: key, sortOrder })),
        );
      } else {
        const hostId = afterKind(draggedKey);
        if (plan.movedTo !== null) {
          if (!mayEdit(hostId)) {
            toast.error(t("hosts.failedToMoveHosts"));
            return;
          }
          await updateHosts([Number(hostId)], placementOf(plan.movedTo));
        }
        await reorderSSHHosts(
          sorted.map(({ key, sortOrder }) => ({ id: Number(key), sortOrder })),
        );
      }
      hostsChanged.notify();
    } catch {
      failed("hosts.failedToReorder");
    }
  };

  const reorderDrop = async (
    draggedKey: string,
    targetKey: string,
    position: "before" | "after",
  ) => {
    const kind = rowKind(draggedKey);
    if (kind === "host" && rowKind(targetKey) === "folder")
      await dropHostOnFolder(afterKind(draggedKey), afterKind(targetKey));
    else if (kind === rowKind(targetKey))
      await dropBeside(draggedKey, targetKey, position);
  };

  const moveFolderInto = async (source: string, target: string) => {
    const paths = collectAllFolderPaths(children);
    const destination = movedFolderPath(paths, source, target);
    if (destination === null) return;
    try {
      await renameFolder(source, destination);
      hostsChanged.notify();
    } catch {
      toast.error(t("hosts.failedToSaveFolder"));
    }
  };

  return {
    moveHostsToFolder,
    moveHostsToParent,
    reorderDrop,
    moveFolderInto,
  };
}

export type TreeMoves = ReturnType<typeof useTreeMoves>;
