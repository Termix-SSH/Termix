import { useCallback, useEffect, useRef, useState } from "react";
import Guacamole from "guacamole-common-js";
import { useTranslation } from "@/app-api";
import { toast } from "sonner";
import { Button, IconButton } from "@/components/button";
import {
  ArrowUpIcon,
  DownloadIcon,
  FileDirectoryIcon,
  FileIcon,
  SyncIcon,
  UploadIcon,
  XIcon,
} from "@/components/icons";
import { LoadingState } from "@/components/loading-state";
import { ActionRow, Pane, ToolRow } from "@/components/pane";
import { ListRow } from "@/components/list";
import {
  downloadFile,
  listDirectory,
  parentPath,
  uploadFile,
  describeUploadError,
  type RemoteFileEntry,
} from "./guacamole-filesystem.ts";
import { saveFile } from "@/lib/save-file";

interface GuacamoleFileBrowserProps {
  filesystem: Guacamole.Object;
  allowUpload: boolean;
  allowDownload: boolean;
  pendingUploads: File[];
  onPendingUploadsHandled: () => void;
  onClose: () => void;
}

export function GuacamoleFileBrowser({
  filesystem,
  allowUpload,
  allowDownload,
  pendingUploads,
  onPendingUploadsHandled,
  onClose,
}: GuacamoleFileBrowserProps) {
  const { t } = useTranslation();
  const [path, setPath] = useState("/");
  const [entries, setEntries] = useState<RemoteFileEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyName, setBusyName] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);
  // The last finished upload, shown in the panel instead of a toast.
  const [done, setDone] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const asked = useRef(0);
  // An upload can end after the person went to another folder.
  const shown = useRef(path);
  shown.current = path;

  const refresh = useCallback(
    async (target: string) => {
      const ask = ++asked.current;
      setLoading(true);
      setError(null);
      try {
        const list = await listDirectory(filesystem, target);
        if (ask !== asked.current) return;
        setEntries(list);
      } catch (err) {
        if (ask !== asked.current) return;
        setEntries([]);
        console.warn("Failed to list the remote folder", err);
        setError(t("remoteDesktop.files.listFailed"));
      }
      setLoading(false);
    },
    [filesystem, t],
  );

  useEffect(() => {
    void refresh(path);
  }, [refresh, path]);

  const upload = useCallback(
    async (files: File[]) => {
      for (const file of files) {
        setBusyName(file.name);
        try {
          await uploadFile(filesystem, path, file);
          setDone(t("remoteDesktop.files.uploaded", { name: file.name }));
        } catch (err) {
          toast.error(
            describeUploadError(err, (key) =>
              t(`remoteDesktop.files.${key}`, { name: file.name }),
            ),
          );
        } finally {
          setBusyName(null);
        }
      }
      void refresh(shown.current);
    },
    [filesystem, path, refresh, t],
  );

  // Files dropped on the display land here so they share the browser's current
  // directory rather than always going to the drive root.
  useEffect(() => {
    if (pendingUploads.length === 0) return;
    onPendingUploadsHandled();
    if (!allowUpload) {
      toast.error(t("remoteDesktop.files.uploadDisabled"));
      return;
    }
    void upload(pendingUploads);
  }, [pendingUploads, onPendingUploadsHandled, allowUpload, upload, t]);

  const download = useCallback(
    async (entry: RemoteFileEntry) => {
      setDownloading(entry.name);
      try {
        const { blob, filename } = await downloadFile(filesystem, entry.path);
        saveFile(filename, blob);
      } catch (err) {
        console.warn("Failed to download the remote file", err);
        toast.error(
          t("remoteDesktop.files.downloadFailed", { name: entry.name }),
        );
      } finally {
        setDownloading(null);
      }
    },
    [filesystem, t],
  );

  return (
    <Pane
      as="aside"
      edge="start"
      aria-label={t("remoteDesktop.files.title")}
      className="flex h-full w-side-list max-w-full shrink-0 flex-col"
    >
      <ToolRow>
        <span className="min-w-0 flex-1 truncate text-normal font-strong">
          {t("remoteDesktop.files.title")}
        </span>
        <IconButton label={t("common.close")} onClick={onClose}>
          <XIcon />
        </IconButton>
      </ToolRow>
      <ToolRow edge="top">
        <IconButton
          label={t("remoteDesktop.files.parent")}
          disabled={path === "/"}
          onClick={() => setPath(parentPath(path))}
        >
          <ArrowUpIcon />
        </IconButton>
        <span
          className="min-w-0 flex-1 truncate font-mono text-small text-fg-dim"
          title={path}
        >
          {path}
        </span>
        <IconButton
          label={t("remoteDesktop.files.refresh")}
          onClick={() => void refresh(path)}
        >
          <SyncIcon />
        </IconButton>
      </ToolRow>
      <Pane
        edge="top"
        role="group"
        aria-label={t("remoteDesktop.files.title")}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        {loading && <LoadingState label={t("common.loading")} />}
        {!loading && error && (
          <p role="alert" className="px-3 py-2 text-small text-error">
            {error}
          </p>
        )}
        {!loading && !error && entries.length === 0 && (
          <p className="px-3 py-2 text-small text-fg-dim">
            {t("remoteDesktop.files.empty")}
          </p>
        )}
        {!loading &&
          !error &&
          entries.map((entry) => (
            <ListRow
              key={entry.path}
              className="px-3"
              icon={entry.isDirectory ? <FileDirectoryIcon /> : <FileIcon />}
              title={entry.name}
              onSelect={
                entry.isDirectory ? () => setPath(entry.path) : undefined
              }
              end={
                !entry.isDirectory &&
                allowDownload && (
                  <IconButton
                    label={t("remoteDesktop.files.download")}
                    disabled={downloading !== null}
                    onClick={() => void download(entry)}
                  >
                    <DownloadIcon />
                  </IconButton>
                )
              }
            />
          ))}
      </Pane>
      {downloading !== null && (
        <p role="status" className="truncate px-3 py-1 text-small text-fg-dim">
          {t("remoteDesktop.files.downloading", { name: downloading })}
        </p>
      )}
      {allowUpload && (
        <ActionRow
          edge="top"
          end={
            <Button
              disabled={busyName !== null}
              onClick={() => fileInputRef.current?.click()}
            >
              <UploadIcon />
              {t("remoteDesktop.files.upload")}
            </Button>
          }
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              if (files.length > 0) void upload(files);
            }}
          />
          <span
            role="status"
            className="min-w-0 flex-1 truncate text-small text-fg-dim"
          >
            {busyName !== null
              ? t("remoteDesktop.files.uploading", { name: busyName })
              : done}
          </span>
        </ActionRow>
      )}
    </Pane>
  );
}
