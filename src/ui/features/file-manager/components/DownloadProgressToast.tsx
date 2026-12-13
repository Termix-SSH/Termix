import { formatTransferMbPerSec } from "../api/transfer-api";
import type { TranslateFn } from "@/app-api";
import { ArrowDownToLine } from "lucide-react";
import { TransferProgressBar } from "./TransferProgressBar";
import { formatFileSize } from "../file-manager-utils";

interface DownloadProgressToastProps {
  t: TranslateFn;
  fileName: string;
  loaded: number;
  total?: number;
  mbPerSec?: number;
}

export function DownloadProgressToast({
  t,
  fileName,
  loaded,
  total,
  mbPerSec,
}: DownloadProgressToastProps) {
  const percent =
    total !== undefined && total > 0
      ? Math.min(100, Math.round((loaded / total) * 100))
      : undefined;

  const speed = formatTransferMbPerSec(mbPerSec);

  return (
    <div className="flex w-[min(calc(100vw-5rem),288px)] max-w-full flex-col gap-2 pr-2">
      <p className="flex items-center gap-2 text-sm font-medium leading-tight">
        <ArrowDownToLine className="size-3.5 shrink-0 text-accent-brand" />
        <span className="truncate">
          {t("fileManager.downloadingFile", { name: fileName })}
        </span>
      </p>
      <TransferProgressBar
        value={percent}
        label={t("fileManager.downloadingFile", { name: fileName })}
      />
      <div className="flex items-center justify-between gap-3 pr-1 text-xs text-muted-foreground">
        <span className="min-w-0 truncate">
          {total !== undefined
            ? t("fileManager.downloadProgressBytes", {
                transferred: formatFileSize(loaded),
                total: formatFileSize(total),
              })
            : formatFileSize(loaded)}
        </span>
        <span
          className={`shrink-0 tabular-nums ${speed ? "font-medium text-foreground" : "invisible"}`}
          aria-hidden={!speed}
        >
          {speed || "0 MB/s"}
        </span>
      </div>
    </div>
  );
}
