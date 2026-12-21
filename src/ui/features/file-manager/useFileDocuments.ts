import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "@/app-api";
import { useConfirm } from "@/components/surface/surface-scope";
import { registerTabCloseGuard } from "@/shell/tab-close-guards";
import type { FileItem } from "./host-types";

export function useFileDocuments(tabId?: string) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [documents, setDocuments] = useState<FileItem[]>([]);
  const [active, setActive] = useState<FileItem | null>(null);
  const dirty = useRef(false);
  const confirmLeave = useCallback(
    (showConfirm = confirm) =>
      !dirty.current ||
      showConfirm({
        title: t("fileManager.discardEdits"),
        confirmLabel: t("hostEditor.discard"),
        destructive: true,
      }),
    [confirm, t],
  );
  useEffect(
    () =>
      tabId
        ? registerTabCloseGuard(tabId, confirmLeave, () => dirty.current)
        : undefined,
    [tabId, confirmLeave],
  );
  async function showDocument(file: FileItem | null) {
    if (file?.path === active?.path || !(await confirmLeave())) return;
    dirty.current = false;
    if (file)
      setDocuments((current) =>
        current.some((doc) => doc.path === file.path)
          ? current
          : [...current, file],
      );
    setActive(file);
  }
  async function closeDocument() {
    if (!(await confirmLeave())) return;
    dirty.current = false;
    setDocuments((current) =>
      current.filter((file) => file.path !== active?.path),
    );
    setActive(null);
  }
  return { documents, active, showDocument, closeDocument, dirty };
}
