import { useEffect, useState } from "react";
import { getDirectorySizes } from "./api/properties-api";
import type { FileItem } from "./host-types";
import { runWithConcurrency } from "./local-transfer-utils";

/**
 * Sizes of the listed folders, filled in the background.
 * undefined is pending, null is unavailable.
 */
export function useFolderSizes(
  files: FileItem[],
  sessionId: string | null,
  off: boolean,
) {
  const [dirSizes, setDirSizes] = useState<Record<string, number | null>>({});

  useEffect(() => {
    setDirSizes({});
    if (!sessionId || off) return;
    const dirs = files
      .filter((f) => f.type === "directory")
      .map((f) => f.path)
      // Sizes in the root folder would read the whole system.
      .filter((p) => p.lastIndexOf("/") > 0);
    let cancelled = false;
    const chunks: string[][] = [];
    for (let i = 0; i < dirs.length; i += 10) {
      chunks.push(dirs.slice(i, i + 10));
    }
    void runWithConcurrency(chunks, 2, async (chunk) => {
      // A folder left behind asks for nothing more.
      if (cancelled) return;
      const sizes = await getDirectorySizes(sessionId, chunk, {
        listing: true,
      }).catch(() => ({}) as Record<string, number>);
      const settled = Object.fromEntries(
        chunk.map((p) => [p, sizes[p] ?? null]),
      );
      if (!cancelled) setDirSizes((prev) => ({ ...prev, ...settled }));
    });
    return () => {
      cancelled = true;
    };
  }, [files, sessionId, off]);

  return dirSizes;
}
