import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { FileIcon, TrashIcon, UploadIcon } from "@/components/icons";
import { kit } from "@/components/kit-looks";
import { List, ListRow } from "@/components/list";
import { LoadingState } from "@/components/loading-state";
import { SectionCard } from "@/components/section-card";
import { InlineView } from "@/components/surface/surface-scope";
import { useCarefulConfirm } from "@/components/surface/careful-confirm";
import type { HostId } from "@/lib/careful-hosts";
import { formatBytes, formatDateTime } from "@/lib/format";
import {
  deleteUnfinishedUpload,
  isSameFile,
  listUnfinishedUploads,
  type UnfinishedUpload,
} from "../api/resumable-upload";

/** Uploads that were cut off: pick the same file again to go on, or delete. */
export default function UnfinishedUploads({
  sessionId,
  host,
  onClose,
  onContinue,
}: {
  sessionId: string;
  host?: { id: HostId } | null;
  onClose: () => void;
  onContinue: (file: File, directory: string) => void;
}) {
  const { t } = useTranslation();
  const { confirm } = useCarefulConfirm(host?.id);
  const input = useRef<HTMLInputElement>(null);
  const picking = useRef<UnfinishedUpload | null>(null);
  const [uploads, setUploads] = useState<UnfinishedUpload[] | null>(null);

  const load = useCallback(async () => {
    try {
      setUploads(await listUnfinishedUploads(sessionId));
    } catch {
      setUploads((current) => current ?? []);
      toast.error(t("fileManager.uploads.loadFailed"));
    }
  }, [sessionId, t]);

  useEffect(() => void load(), [load]);

  const pick = (upload: UnfinishedUpload) => {
    picking.current = upload;
    input.current?.click();
  };

  const picked = async (file: File | undefined) => {
    const upload = picking.current;
    if (!file || !upload) return;
    if (!(await isSameFile(file, upload).catch(() => false))) {
      toast.error(t("fileManager.uploads.otherFile", { name: upload.name }));
      return;
    }
    onContinue(file, upload.directory);
    onClose();
  };

  const remove = async (upload: UnfinishedUpload) => {
    const sure = await confirm({
      title: t("fileManager.uploads.deleteConfirm", { name: upload.name }),
      confirmLabel: t("fileManager.uploads.delete"),
    });
    if (!sure) return;
    try {
      await deleteUnfinishedUpload(sessionId, upload.id);
    } catch {
      toast.error(t("fileManager.uploads.deleteFailed"));
    }
    await load();
  };

  return (
    <InlineView
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("fileManager.uploads.title")}
    >
      <SectionCard title={t("fileManager.uploads.title")}>
        <p className="text-small text-fg-dim">
          {t("fileManager.uploads.description")}
        </p>
        <input
          ref={input}
          type="file"
          hidden
          aria-label={t("fileManager.uploads.continue")}
          onChange={(event) => {
            void picked(event.target.files?.[0]);
            event.target.value = "";
          }}
        />
        <List
          label={t("fileManager.uploads.title")}
          className={kit.field}
          empty={
            uploads === null ? (
              <LoadingState />
            ) : (
              <EmptyState
                icon={UploadIcon}
                title={t("fileManager.uploads.empty")}
              />
            )
          }
        >
          {(uploads ?? []).map((upload) => (
            <ListRow
              key={upload.id}
              className="h-auto min-h-row py-2 pointer-coarse:h-auto pointer-coarse:min-h-touch"
              icon={<FileIcon />}
              title={
                <>
                  <span className="block truncate" title={upload.name}>
                    {upload.name}
                  </span>
                  <span className="flex flex-wrap gap-x-3 text-small text-fg-dim">
                    <span
                      className="truncate font-mono"
                      title={upload.directory}
                    >
                      {upload.directory}
                    </span>
                    <span>
                      {t("fileManager.uploads.sent", {
                        sent: formatBytes(upload.sent),
                        size: formatBytes(upload.size),
                      })}
                    </span>
                    <time dateTime={upload.updatedAt}>
                      {formatDateTime(upload.updatedAt)}
                    </time>
                  </span>
                </>
              }
              actions={
                <Button size="sm" variant="ghost" onClick={() => pick(upload)}>
                  <UploadIcon />
                  {t("fileManager.uploads.continue")}
                </Button>
              }
              menu={[
                {
                  id: "continue",
                  label: t("fileManager.uploads.continue"),
                  icon: <UploadIcon />,
                  onSelect: () => pick(upload),
                },
                {
                  id: "delete",
                  label: t("fileManager.uploads.delete"),
                  icon: <TrashIcon />,
                  danger: true,
                  onSelect: () => void remove(upload),
                },
              ]}
            />
          ))}
        </List>
      </SectionCard>
    </InlineView>
  );
}
