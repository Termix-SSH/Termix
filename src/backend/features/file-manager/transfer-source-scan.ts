import type { SFTPWrapper } from "ssh2";
import { readSftpSample, type TransferEntry } from "./transfer-scan.js";
import {
  buildTransferScanSummary,
  estimateIncompressibleSample,
  type TransferScanSummary,
} from "./transfer-routing.js";

/** Sizes and a taste of the biggest files, to pick the fastest way. */
export async function summarizeScan(
  sftp: SFTPWrapper,
  entries: TransferEntry[],
  checkpoint: () => void = () => {},
): Promise<TransferScanSummary> {
  const files = entries.filter((entry) => entry.kind === "file");
  const summary = buildTransferScanSummary(files);
  const candidates = files
    .filter((item) => item.size > 0)
    .sort((a, b) => b.size - a.size)
    .slice(0, 3);
  let sampledBytes = 0;
  let sampledIncompressibleBytes = 0;
  for (const item of candidates) {
    checkpoint();
    try {
      const sample = await readSftpSample(sftp, item.sourcePath, item.size);
      sampledBytes += sample.length;
      if (estimateIncompressibleSample(sample)) {
        sampledIncompressibleBytes += sample.length;
      }
    } catch {
      /* Extension-based routing remains the safe fallback. */
    }
  }
  if (sampledBytes > 0) {
    summary.sampledIncompressibleRatio =
      sampledIncompressibleBytes / sampledBytes;
  }
  return summary;
}
