import type { TransferPlatform } from "./transfer-paths.js";
import { deflateRawSync } from "node:zlib";

export type TransferMethodPreference = "auto" | "tar" | "item_sftp";

export interface TransferScanSummary {
  fileCount: number;
  totalBytes: number;
  largestFileBytes: number;
  /** Share of total bytes in likely incompressible file types (0 to 1). */
  incompressibleRatio: number;
  /** Share inferred from bounded content samples, when available. */
  sampledIncompressibleRatio?: number;
}

const INCOMPRESSIBLE_EXT =
  /\.(zip|gz|bz2|xz|7z|rar|tar|tgz|jpg|jpeg|png|gif|webp|mp3|mp4|mkv|avi|mov|wmv|iso|dmg|deb|rpm|pdf|db|sqlite|wasm|vmdk|qcow2)$/i;

const GB = 1024 * 1024 * 1024;

function isLikelyIncompressiblePath(path: string): boolean {
  return INCOMPRESSIBLE_EXT.test(path);
}

export function buildTransferScanSummary(
  items: Array<{ sourcePath: string; size: number }>,
): TransferScanSummary {
  let totalBytes = 0;
  let largestFileBytes = 0;
  let incompressibleBytes = 0;

  for (const item of items) {
    totalBytes += item.size;
    largestFileBytes = Math.max(largestFileBytes, item.size);
    if (isLikelyIncompressiblePath(item.sourcePath)) {
      incompressibleBytes += item.size;
    }
  }

  return {
    fileCount: items.length,
    totalBytes,
    largestFileBytes,
    incompressibleRatio: totalBytes > 0 ? incompressibleBytes / totalBytes : 0,
  };
}

export function estimateIncompressibleSample(data: Buffer): boolean {
  if (data.length === 0) return false;
  return deflateRawSync(data, { level: 1 }).length / data.length >= 0.9;
}

function effectiveIncompressibleRatio(summary: TransferScanSummary): number {
  return summary.sampledIncompressibleRatio ?? summary.incompressibleRatio;
}

type ArchiveTransferReasonKey =
  | "user_item_sftp"
  | "user_tar"
  | "tar_unavailable"
  | "windows_host"
  | "auto_multi_large"
  | "auto_single_large_in_archive"
  | "auto_many_incompressible"
  | "auto_many_files"
  | "auto_default";

export interface ArchiveTransferChoice {
  method: "tar" | "item_sftp";
  /** i18n key suffix under transfer.methodReason.* */
  reason: ArchiveTransferReasonKey;
}

const tar = (reason: ArchiveTransferReasonKey): ArchiveTransferChoice => ({
  method: "tar",
  reason,
});
const items = (reason: ArchiveTransferReasonKey): ArchiveTransferChoice => ({
  method: "item_sftp",
  reason,
});

/** What the sizes and file types say, on hosts that both have tar. */
function chooseBySize(summary: TransferScanSummary): ArchiveTransferChoice {
  const { fileCount, totalBytes, largestFileBytes } = summary;
  const incompressible = effectiveIncompressibleRatio(summary);

  if (fileCount <= 1)
    return items(
      largestFileBytes >= 2 * GB
        ? "auto_single_large_in_archive"
        : "auto_default",
    );
  // With a large file tar only pays off when the data gets smaller.
  if (largestFileBytes >= 2 * GB && incompressible < 0.7)
    return tar("auto_multi_large");
  if (
    incompressible >= 0.85 ||
    (totalBytes >= 10 * GB && incompressible >= 0.5)
  )
    return items("auto_many_incompressible");
  if (fileCount >= 100 || (fileCount > 5 && incompressible < 0.7))
    return tar("auto_many_files");
  return items("auto_default");
}

/** Choose tar or one file at a time for a folder or several items. */
export function chooseArchiveMethod(
  preference: TransferMethodPreference,
  summary: TransferScanSummary,
  platforms: TransferPlatform[],
  bothHaveTar: boolean,
): ArchiveTransferChoice {
  if (preference === "item_sftp") return items("user_item_sftp");
  if (preference === "auto" && platforms.includes("windows"))
    return items("windows_host");
  if (!bothHaveTar) return items("tar_unavailable");
  return preference === "tar" ? tar("user_tar") : chooseBySize(summary);
}
