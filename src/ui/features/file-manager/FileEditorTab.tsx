import { useMemo, useRef, useImperativeHandle } from "react";
import { type TabProps, useTranslation } from "@/app-api";
import { FullLayout } from "@/components/layouts/layouts";
import { useConfirm } from "@/components/surface/surface-scope";
import { FileDocument } from "./components/FileDocument";
import type { FileItem, SSHHost } from "./host-types";

export default function FileEditorTab({
  tab,
  sshHost,
  shell,
  handleRef,
}: TabProps) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const dirty = useRef(false);
  const path = tab.data?.path;
  const file = useMemo<FileItem | null>(
    () =>
      typeof path === "string"
        ? { path, name: path.slice(path.lastIndexOf("/") + 1), type: "file" }
        : null,
    [path],
  );
  useImperativeHandle(
    handleRef,
    () => ({
      confirmClose: () =>
        !dirty.current ||
        confirm({
          title: t("fileManager.discardEdits"),
          confirmLabel: t("hostEditor.discard"),
          destructive: true,
        }),
    }),
    [confirm, t],
  );
  if (!file || !sshHost) return null;
  return (
    <FullLayout>
      <FileDocument
        file={file}
        sshHost={sshHost as unknown as SSHHost}
        sshSessionId={String(sshHost.id)}
        onDirtyChange={(value) => {
          dirty.current = value;
        }}
        onClose={() => shell.closeTab(tab.id)}
      />
    </FullLayout>
  );
}
