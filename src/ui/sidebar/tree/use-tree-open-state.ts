import { useEffect, useState } from "react";
import { saveLocalJson, readLocalJson } from "@/lib/local-storage";
import type { Host, HostFolder } from "@/types/ui-types";
import { openFoldersFromOriginal } from "../retired-layout-storage";
import {
  collectAllFolderPaths,
  collectAllHosts,
  hostExpandKey,
  pathToHost,
} from "./visible-rows";

const OPEN_FOLDERS = "hostOpenFolders";
// Parent hosts start open, unlike folders, so a host moved under another
// does not seem to be gone. These are the ones the user closed.
const CLOSED_PARENTS = "hostClosedParents";

function savedKeys(storage: string): Set<string> {
  const saved = readLocalJson(storage);
  return new Set(Array.isArray(saved) ? (saved as string[]) : []);
}

const toggled = (keys: Set<string>, key: string) => {
  const next = new Set(keys);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
};

/** Which folders and parent hosts are unfolded, kept between visits. */
export function useTreeOpenState(children: (Host | HostFolder)[]) {
  const [openFolders, setOpenFolders] = useState(() => savedKeys(OPEN_FOLDERS));
  const [closedParents, setClosedParents] = useState(() =>
    savedKeys(CLOSED_PARENTS),
  );
  const [revealed, setRevealed] = useState<{ hostId: string } | null>(null);

  useEffect(() => saveLocalJson(OPEN_FOLDERS, [...openFolders]), [openFolders]);
  useEffect(
    () => saveLocalJson(CLOSED_PARENTS, [...closedParents]),
    [closedParents],
  );

  useEffect(() => {
    const open = openFoldersFromOriginal(collectAllFolderPaths(children));
    if (open) setOpenFolders(open);
  }, [children]);

  useEffect(() => {
    const expandAll = () => {
      setOpenFolders(new Set(collectAllFolderPaths(children)));
      setClosedParents(new Set());
    };
    const collapseAll = () => {
      setOpenFolders(new Set());
      setClosedParents(
        new Set(
          collectAllHosts(children)
            .filter((host) => host.childHosts?.length)
            .map(hostExpandKey),
        ),
      );
    };
    // Unfolds what is above a host, like one just opened.
    const reveal = (event: Event) => {
      const hostId = (event as CustomEvent<unknown>).detail;
      if (typeof hostId !== "string") return;
      const path = pathToHost(children, hostId);
      if (!path) return;
      setRevealed({ hostId });
      setOpenFolders((open) =>
        path.folders.every((folder) => open.has(folder))
          ? open
          : new Set([...open, ...path.folders]),
      );
      setClosedParents((closed) => {
        const keys = path.parents.map(hostExpandKey);
        return keys.some((key) => closed.has(key))
          ? new Set([...closed].filter((key) => !keys.includes(key)))
          : closed;
      });
    };
    window.addEventListener("hosts:expand-all", expandAll);
    window.addEventListener("hosts:collapse-all", collapseAll);
    window.addEventListener("hosts:reveal", reveal);
    return () => {
      window.removeEventListener("hosts:expand-all", expandAll);
      window.removeEventListener("hosts:collapse-all", collapseAll);
      window.removeEventListener("hosts:reveal", reveal);
    };
  }, [children]);

  return {
    openFolders,
    closedParents,
    /** The host to scroll to once its row is there. */
    revealed,
    toggleFolder: (path: string) =>
      setOpenFolders((open) => toggled(open, path)),
    toggleParent: (key: string) =>
      setClosedParents((closed) => toggled(closed, key)),
  };
}

export type TreeOpenState = ReturnType<typeof useTreeOpenState>;
