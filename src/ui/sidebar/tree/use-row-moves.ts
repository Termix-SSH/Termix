import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "@/app-api";
import type { Host, HostFolder } from "@/types/ui-types";
import type { RowMoves } from "./row-moves-context";
import { folderChoices, neighbourRow } from "./tree-moves";
import type { TreeMoves } from "./use-tree-moves";
import { collectAllFolderPaths, rowKind } from "./visible-rows";

/**
 * Moving a row with the keys or its menu. The returned object stays the
 * same: rows read it through context and a new one would redraw them all.
 */
export function useRowMoves({
  children,
  hostsById,
  moves,
  keepFocus,
}: {
  children: (Host | HostFolder)[];
  hostsById: Map<string, Host>;
  moves: TreeMoves;
  /** Follows a moved row, or lands on the folder it went into. */
  keepFocus: (...keys: string[]) => void;
}) {
  const { t } = useTranslation();
  /** Read out after a row was moved. */
  const [moved, setMoved] = useState("");

  const current: RowMoves = {
    canStep: (key, by) => !!neighbourRow(children, key, by),
    step: (key, by) => {
      const next = neighbourRow(children, key, by);
      if (!next) return;
      setMoved(
        t("hosts.movedToPlace", {
          place: next.at + 1,
          total: next.beside.length,
        }),
      );
      void moves.reorderDrop(key, next.key, by < 0 ? "before" : "after");
    },
    folders: (key) =>
      folderChoices(key, hostsById, collectAllFolderPaths(children)),
    moveTo: (key, folder) => {
      const own = key.slice(key.indexOf(":") + 1);
      if (rowKind(key) === "folder") {
        const name = own.split(" / ").at(-1);
        keepFocus(
          `folder:${folder ? `${folder} / ${name}` : name}`,
          `folder:${folder}`,
        );
        void moves.moveFolderInto(own, folder);
      } else {
        keepFocus(`${folder}>${key}`, `folder:${folder}`);
        void moves.moveHostsToFolder([own], folder);
      }
    },
  };
  const latest = useRef(current);
  useLayoutEffect(() => {
    latest.current = current;
  });
  const [rowMoves] = useState<RowMoves>(() => ({
    canStep: (...args) => latest.current.canStep(...args),
    step: (...args) => latest.current.step(...args),
    folders: (...args) => latest.current.folders(...args),
    moveTo: (...args) => latest.current.moveTo(...args),
  }));
  return { rowMoves, moved };
}
