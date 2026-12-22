import { useEffect, useMemo, useState } from "react";
import { getSSHFolders } from "@/main-axios";
import type { Host } from "@/types/ui-types";

function useFolderMeta() {
  const [meta, setMeta] = useState<
    Map<string, { color?: string; icon?: string }>
  >(new Map());
  useEffect(() => {
    let cancelled = false;
    const load = () => {
      getSSHFolders()
        .then((folders) => {
          if (cancelled) return;
          setMeta(
            new Map(
              folders.map((folder) => [
                folder.name,
                {
                  color: folder.color ?? undefined,
                  icon: folder.icon ?? undefined,
                },
              ]),
            ),
          );
        })
        .catch(() => {});
    };
    load();
    window.addEventListener("termix:hosts-changed", load);
    return () => {
      cancelled = true;
      window.removeEventListener("termix:hosts-changed", load);
    };
  }, []);
  return meta;
}

/** The folders FolderPathPicker offers, with their colors and icons. */
export function useFolderOptions(hosts: Host[]) {
  const folderMeta = useFolderMeta();
  // Folders come from hosts and from folder records, with every parent path.
  const folderPaths = useMemo(() => {
    const set = new Set<string>();
    const add = (path: string) => {
      let built = "";
      for (const part of path.split(" / ")) {
        built = built ? `${built} / ${part}` : part;
        set.add(built);
      }
    };
    for (const item of hosts) if (item.folder) add(item.folder);
    for (const path of folderMeta.keys()) add(path);
    return [...set];
  }, [hosts, folderMeta]);
  return { folderPaths, folderMeta };
}
