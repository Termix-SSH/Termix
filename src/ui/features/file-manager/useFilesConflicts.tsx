import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { listSSHFiles } from "./api/ssh-file-operations-api";
import {
  applyUploadPlan,
  resolveNameConflicts,
  uploadRoots,
  type ConflictChoice,
  type NameConflict,
  type NamedItem,
} from "./lib/name-conflicts";
import type { useFilesState } from "./useFilesState";

export function useFilesConflicts(
  stateActions: ReturnType<typeof useFilesState>,
) {
  const {
    sshSessionId,
    currentPath,
    t,
    files,
    isLoading,
    lastSuccessfulPathRef,
    setUndoHistory,
  } = stateActions;

  const [nameConflict, setNameConflict] = useState<
    (NameConflict & { id: number }) | null
  >(null);
  const conflictSequence = useRef(0);
  const pendingConflict = useRef<
    ((choice: ConflictChoice | null) => void) | null
  >(null);
  const planningConflicts = useRef(false);
  const conflictContext = useRef(0);

  function resolveConflict(choice: ConflictChoice | null) {
    const resolve = pendingConflict.current;
    pendingConflict.current = null;
    setNameConflict(null);
    resolve?.(choice);
  }

  useEffect(
    () => () => {
      conflictContext.current++;
      pendingConflict.current?.(null);
      pendingConflict.current = null;
      setNameConflict(null);
    },
    [sshSessionId, currentPath],
  );

  async function planConflicts<T extends NamedItem>(
    items: T[],
    targetDir: string,
    sameDirectoryCopy?: (item: T) => boolean,
  ) {
    if (!sshSessionId) return null;
    if (planningConflicts.current) {
      toast.info(t("fileManager.conflictBusy"));
      return null;
    }
    planningConflicts.current = true;
    const context = conflictContext.current;
    try {
      const target = targetDir.replace(/\/+$/, "");
      // The list on screen can still be the last folder's right after a move.
      const listed =
        !isLoading &&
        target === currentPath.replace(/\/+$/, "") &&
        target === lastSuccessfulPathRef.current.replace(/\/+$/, "");
      const existing = listed
        ? files
        : (await listSSHFiles(sshSessionId, targetDir, { force: true })).files;
      if (context !== conflictContext.current) return null;
      const plan = await resolveNameConflicts(
        items,
        existing,
        (conflict) =>
          new Promise((resolve) => {
            pendingConflict.current = resolve;
            setNameConflict({ ...conflict, id: ++conflictSequence.current });
          }),
        sameDirectoryCopy,
      );
      return context === conflictContext.current ? plan : null;
    } finally {
      planningConflicts.current = false;
    }
  }

  /** Resolve name conflicts for an upload batch; null = cancelled or refused. */
  async function planUpload<F extends { relativePath: string }>(
    files: F[],
    emptyDirs: string[],
    targetDir: string,
  ) {
    const uploadPlan = await planConflicts(
      uploadRoots(files, emptyDirs),
      targetDir,
    ).catch((): null => {
      toast.error(t("fileManager.failedToUploadFile"));
      return null;
    });
    if (!uploadPlan) return null;
    if (
      uploadPlan.some(
        ({ item, overwrite, existing }) =>
          overwrite && existing && existing.type !== item.type,
      )
    ) {
      toast.error(t("fileManager.conflictTypeMismatch"));
      return null;
    }
    if (uploadPlan.some((entry) => entry.overwrite)) setUndoHistory([]);
    return applyUploadPlan(files, emptyDirs, uploadPlan);
  }
  return { planUpload, planConflicts, nameConflict, resolveConflict };
}
