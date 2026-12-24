import React, { lazy, Suspense, useState, useEffect } from "react";
import { Button } from "@/components/button";
import { LoadingState } from "@/components/loading-state";
import { toast } from "sonner";
import { runDownloadJob } from "../lib/file-jobs";
import { useTranslation } from "@/app-api";
import {
  ArrowSwitchIcon,
  DownloadIcon,
  EyeClosedIcon,
  EyeIcon,
  FileIcon,
  SyncIcon,
} from "@/components/icons";
import {
  readSSHFile,
  downloadSSHFileStream,
  getSSHStatus,
  connectSSH,
} from "../api/ssh-file-operations-api";
import type { FileItem, SSHHost } from "../host-types";

import { kit } from "@/components/kit-looks";
const CodeDiff = lazy(() =>
  import("./CodeDiff.tsx").then((module) => ({ default: module.CodeDiff })),
);

interface DiffViewerProps {
  file1: FileItem;
  file2: FileItem;
  sshSessionId: string;
  sshHost: SSHHost;
  onDownload1?: () => void;
  onDownload2?: () => void;
}

export function DiffViewer({
  file1,
  file2,
  sshSessionId,
  sshHost,
}: DiffViewerProps) {
  const { t } = useTranslation();
  const [content1, setContent1] = useState<string>("");
  const [content2, setContent2] = useState<string>("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [diffMode, setDiffMode] = useState<"side-by-side" | "inline">(
    "side-by-side",
  );
  const [showLineNumbers, setShowLineNumbers] = useState(true);

  const ensureSSHConnection = async () => {
    try {
      const status = await getSSHStatus(sshSessionId);
      if (!status.connected) {
        await connectSSH(sshSessionId, {
          hostId: sshHost.id,
          connectionOrigin: sshHost.connectionOrigin,
          syncId: sshHost.syncId ?? null,
          ip: sshHost.ip,
          port: sshHost.port,
          username: sshHost.username,
          password: sshHost.password,
          sshKey: sshHost.key,
          keyPassword: sshHost.keyPassword,
          authType: sshHost.authType,
          credentialId: sshHost.credentialId,
          userId: sshHost.userId,
        });
      }
    } catch {
      await connectSSH(sshSessionId, {
        hostId: sshHost.id,
        connectionOrigin: sshHost.connectionOrigin,
        syncId: sshHost.syncId ?? null,
        ip: sshHost.ip,
        port: sshHost.port,
        username: sshHost.username,
        password: sshHost.password,
        sshKey: sshHost.key,
        keyPassword: sshHost.keyPassword,
        authType: sshHost.authType,
        credentialId: sshHost.credentialId,
        userId: sshHost.userId,
      });
    }
  };

  const loadFileContents = async () => {
    if (file1.type !== "file" || file2.type !== "file") {
      setError(t("fileManager.canOnlyCompareFiles"));
      return;
    }

    try {
      setIsLoading(true);
      setError(null);

      await ensureSSHConnection();

      const [response1, response2] = await Promise.all([
        readSSHFile(sshSessionId, file1.path),
        readSSHFile(sshSessionId, file2.path),
      ]);

      setContent1(response1.content || "");
      setContent2(response2.content || "");
    } catch (error: unknown) {
      const err = error as {
        message?: string;
        response?: { data?: { tooLarge?: boolean; error?: string } };
      };
      const errorData = err?.response?.data;
      if (errorData?.tooLarge) {
        setError(t("fileManager.fileTooLarge", { error: errorData.error }));
      } else if (
        err.message?.includes("connection") ||
        err.message?.includes("established")
      ) {
        setError(
          t("fileManager.sshConnectionFailed", {
            name: sshHost.name,
            ip: sshHost.ip,
            port: sshHost.port,
          }),
        );
      } else {
        setError(
          t("fileManager.loadFileFailed", {
            error:
              err.message || errorData?.error || t("fileManager.unknownError"),
          }),
        );
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleDownloadFile = async (file: FileItem) => {
    try {
      await runDownloadJob({
        sessionId: sshSessionId,
        name: file.name,
        run: async (onProgress, signal, transfer) => {
          await ensureSSHConnection();
          signal.throwIfAborted();
          await downloadSSHFileStream(
            sshSessionId,
            file.path,
            onProgress,
            signal,
            transfer,
          );
        },
      });
    } catch (error: unknown) {
      const err = error as { message?: string };
      toast.error(
        t("fileManager.downloadFileFailed") +
          ": " +
          (err.message || t("fileManager.unknownError")),
      );
    }
  };

  useEffect(() => {
    loadFileContents();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loads again only when the files or the session change
  }, [file1, file2, sshSessionId]);

  if (isLoading) {
    return (
      <div className={`h-full flex items-center justify-center ${kit.content}`}>
        <LoadingState label={t("fileManager.loadingFileComparison")} />
      </div>
    );
  }

  if (error) {
    return (
      <div className={`h-full flex items-center justify-center ${kit.content}`}>
        <div className="text-center max-w-dialog">
          <FileIcon className="size-preview-icon mx-auto mb-4 text-error opacity-50" />
          <p className="text-error mb-4">{error}</p>
          <Button onClick={loadFileContents} variant="outline">
            <SyncIcon className="w-4 h-4 me-2" />
            {t("fileManager.reload")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className={`h-full flex flex-col ${kit.content}`}>
      <div className={`flex-shrink-0 p-3 ${kit.lineBottom}`}>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-4">
            <div className="text-normal">
              <span className="text-fg-dim">{t("fileManager.compare")}:</span>
              <span className="font-strong text-ok mx-2">{file1.name}</span>
              <ArrowSwitchIcon className="w-4 h-4 inline mx-1" />
              <span className="font-strong text-link">{file2.name}</span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                setDiffMode(
                  diffMode === "side-by-side" ? "inline" : "side-by-side",
                )
              }
            >
              {diffMode === "side-by-side"
                ? t("fileManager.sideBySide")
                : t("fileManager.inline")}
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowLineNumbers(!showLineNumbers)}
              title={t("fileManager.lineNumbers")}
              aria-label={t("fileManager.lineNumbers")}
              aria-pressed={showLineNumbers}
            >
              {showLineNumbers ? (
                <EyeIcon className="w-4 h-4" />
              ) : (
                <EyeClosedIcon className="w-4 h-4" />
              )}
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() => handleDownloadFile(file1)}
              title={t("fileManager.downloadFile", { name: file1.name })}
            >
              <DownloadIcon className="w-4 h-4 me-1" />
              {file1.name}
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() => handleDownloadFile(file2)}
              title={t("fileManager.downloadFile", { name: file2.name })}
            >
              <DownloadIcon className="w-4 h-4 me-1" />
              {file2.name}
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={loadFileContents}
              title={t("fileManager.refresh")}
              aria-label={t("fileManager.refresh")}
            >
              <SyncIcon className="w-4 h-4" />
            </Button>
          </div>
        </div>
      </div>

      <div className="min-h-0 flex-1" dir="ltr">
        <Suspense fallback={<LoadingState />}>
          <CodeDiff
            fileName={file1.name}
            original={content1}
            modified={content2}
            sideBySide={diffMode === "side-by-side"}
            showLineNumbers={showLineNumbers}
          />
        </Suspense>
      </div>
    </div>
  );
}
