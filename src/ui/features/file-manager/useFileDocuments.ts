import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "@/app-api";
import { useConfirm } from "@/components/surface/surface-hooks";
import { registerTabCloseGuard } from "@/shell/tab-close-guards";
import type { FileItem } from "./host-types";

/** How the open document is shown: at a line, or following what is added. */
export interface DocumentView {
  line?: number;
  follow?: boolean;
  /** Its bytes, for binary files or on request. */
  hex?: boolean;
  /** Changes each time, so asking for the same line again still moves. */
  nonce?: number;
}

export function useFileDocuments(tabId?: string) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [documents, setDocuments] = useState<FileItem[]>([]);
  const [active, setActive] = useState<FileItem | null>(null);
  const [view, setView] = useState<DocumentView>({});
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
  async function showDocument(file: FileItem | null, next: DocumentView = {}) {
    const same = file?.path === active?.path;
    const asked = next.line ?? next.follow ?? next.hex;
    if (same && asked === undefined) return;
    // Jumping to a line of the open file keeps what was typed in it.
    if (!same || next.follow || next.hex) {
      if (!(await confirmLeave())) return;
      dirty.current = false;
    }
    setView({ ...next, nonce: Date.now() });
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
  return { documents, active, view, showDocument, closeDocument, dirty };
}
