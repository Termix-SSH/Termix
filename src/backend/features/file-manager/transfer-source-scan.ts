import { type SFTPWrapper, throwIfCancelled } from "./transfer-state.js";
import { collectFileWorkItems, readSftpSample } from "./transfer-scan.js";
import {
  buildTransferScanSummary,
  estimateIncompressibleSample,
} from "./transfer-routing.js";

export async function scanSourcePathsForRouting(
  sftp: SFTPWrapper,
  sourcePaths: string[],
  transferId: string,
) {
  const scanItems: Array<{ sourcePath: string; size: number }> = [];
  for (const sourcePath of sourcePaths) {
    throwIfCancelled(transferId);
    const work = await collectFileWorkItems(sftp, sourcePath, "/");
    scanItems.push(
      ...work.map((w) => ({ sourcePath: w.sourcePath, size: w.size })),
    );
  }
  const summary = buildTransferScanSummary(scanItems);
  const candidates = [...scanItems]
    .filter((item) => item.size > 0)
    .sort((a, b) => b.size - a.size)
    .slice(0, 3);
  let sampledBytes = 0;
  let sampledIncompressibleBytes = 0;
  for (const item of candidates) {
    throwIfCancelled(transferId);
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
