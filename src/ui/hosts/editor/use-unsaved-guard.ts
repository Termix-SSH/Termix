import { useConfirm } from "@/components/surface/surface-hooks";
import { registerTabCloseGuard } from "@/shell/tab-close-guards";
import { useRef, useCallback, useEffect } from "react";
import { useTranslation } from "react-i18next";

/** Asks before unsaved changes go away with the tab. */
export function useUnsavedGuard(tabId: string) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const dirty = useRef(false);
  const ask = useCallback(
    async (showConfirm = confirm) => {
      if (!dirty.current) return true;
      return showConfirm({
        title: t("common.unsavedChanges"),
        description: t("hosts.unsavedChangesDescription"),
        confirmLabel: t("hosts.discardChanges"),
        cancelLabel: t("hosts.keepEditing"),
      });
    },
    [confirm, t],
  );
  useEffect(
    () => registerTabCloseGuard(tabId, ask, () => dirty.current),
    [tabId, ask],
  );
  const setDirty = useCallback((value: boolean) => {
    dirty.current = value;
  }, []);
  return { setDirty, ask };
}
