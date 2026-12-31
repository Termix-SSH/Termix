import { fileLogger } from "@/lib/frontend-logger";
import { fileManagerApi, handleApiError } from "./client";

// ============================================================================
// HOST-TO-HOST TRANSFER
// ============================================================================

export type TransferMethodPreference = "auto" | "tar" | "item_sftp";

interface TransferScanSummary {
  fileCount: number;
  totalBytes: number;
  largestFileBytes: number;
  incompressibleRatio: number;
}

export interface TransferMethodPreview {
  methodPreference: TransferMethodPreference;
  resolvedMethod: "tar" | "item_sftp";
  reasonKey: string;
  sourcePlatform: "unix" | "windows";
  destPlatform: "unix" | "windows";
  sourceHasTar: boolean;
  destHasTar: boolean;
  summary: TransferScanSummary;
}

export async function getTransferMethodPreview(
  sourceSessionId: string,
  sourcePaths: string[],
  destSessionId: string,
  destPath: string,
  methodPreference?: TransferMethodPreference,
): Promise<TransferMethodPreview> {
  try {
    const response = await fileManagerApi().post<TransferMethodPreview>(
      "/transferMethodPreview",
      {
        sourceSessionId,
        sourcePaths,
        destSessionId,
        destPath,
        methodPreference: methodPreference ?? "auto",
      },
    );
    return response.data;
  } catch (error) {
    handleApiError(error, "preview transfer method");
  }
}

interface TransferHopMetrics {
  id: string;
  mbPerSec?: number;
}

interface TransferTimings {
  prepareDestMs?: number;
  compressMs?: number;
  transferMs?: number;
  extractMs?: number;
  verifyMs?: number;
  directBenchmarkMs?: number;
  relayBenchmarkMs?: number;
  sourceDeleteMs?: number;
  totalMs?: number;
  transferBytes?: number;
  endToEndMbPerSec?: number;
  hops?: TransferHopMetrics[];
}

export interface TransferProgressResponse {
  transferId: string;
  status: "running" | "success" | "partial" | "error" | "cancelled";
  phase:
    | "compressing"
    | "transferring"
    | "benchmarking"
    | "verifying"
    | "extracting";
  bytesTransferred?: number;
  totalBytes?: number;
  itemsCompleted?: number;
  totalItems?: number;
  failedPaths?: string[];
  message?: string;
  method?: "stream" | "tar" | "item_sftp" | "direct_rsync";
  sourcePaths?: string[];
  destPath?: string;
  sourceSessionId?: string;
  destSessionId?: string;
  startedAt?: number;
  timings?: TransferTimings;
  sourceDeleted?: boolean;
  moveRequested?: boolean;
  partialDestRemaining?: boolean;
  cleanupCompleted?: boolean;
  retryable?: boolean;
  integrityVerified?: boolean;
  parallelSegmentCount?: number;
}

export async function transferToHost(
  sourceSessionId: string,
  sourcePaths: string[],
  destSessionId: string,
  destPath: string,
  move?: boolean,
  methodPreference?: TransferMethodPreference,
  parallelSegmentCount?: number,
): Promise<{ transferId: string }> {
  try {
    fileLogger.info("Starting host transfer", {
      operation: "host_transfer",
      sourceSessionId,
      destSessionId,
      sourcePaths,
      destPath,
      move,
      methodPreference,
      parallelSegmentCount,
    });

    const response = await fileManagerApi().post<{ transferId: string }>(
      "/transferToHost",
      {
        sourceSessionId,
        sourcePaths,
        destSessionId,
        destPath,
        move,
        methodPreference: methodPreference ?? "auto",
        parallelSegmentCount,
      },
    );

    return response.data;
  } catch (error) {
    fileLogger.error("Failed to start host transfer", error, {
      operation: "host_transfer",
      sourceSessionId,
      destSessionId,
      sourcePaths,
    });
    handleApiError(error, "transfer to host");
  }
}

export async function getTransferStatus(
  transferId: string,
): Promise<TransferProgressResponse> {
  try {
    const response = await fileManagerApi().get<TransferProgressResponse>(
      `/transferStatus/${transferId}`,
    );
    return response.data;
  } catch (error) {
    handleApiError(error, "get transfer status");
  }
}

export async function listActiveTransfers(): Promise<{
  transfers: TransferProgressResponse[];
}> {
  try {
    const response = await fileManagerApi().get<{
      transfers: TransferProgressResponse[];
    }>("/activeTransfers");
    return response.data;
  } catch (error) {
    handleApiError(error, "list active transfers");
  }
}

export async function cleanupCancelledTransfer(
  transferId: string,
): Promise<{ removedPaths: string[]; failedPaths: string[] }> {
  try {
    const response = await fileManagerApi().post<{
      removedPaths: string[];
      failedPaths: string[];
    }>(`/transferCleanup/${transferId}`);
    return response.data;
  } catch (error) {
    handleApiError(error, "clean up cancelled transfer");
  }
}

// ============================================================================
// FILE MANAGER DATA
// ============================================================================

export interface TransferDestination {
  id: number;
  userId: string;
  sourceHostId: number;
  destHostId: number;
  destPath: string;
  destPathLabel?: string;
  lastUsed?: string;
}

export async function getTransferRecent(
  sourceHostId: number,
): Promise<TransferDestination[]> {
  try {
    const response = await fileManagerApi().get<TransferDestination[]>(
      "/transfer-recent",
      {
        params: { sourceHostId },
      },
    );
    return response.data;
  } catch (error) {
    handleApiError(error, "get transfer recent destinations");
  }
}

export async function addTransferRecent(
  sourceHostId: number,
  destHostId: number,
  destPath: string,
  destPathLabel?: string,
): Promise<Record<string, unknown>> {
  try {
    const response = await fileManagerApi().post<Record<string, unknown>>(
      "/transfer-recent",
      {
        sourceHostId,
        destHostId,
        destPath,
        destPathLabel,
      },
    );
    return response.data;
  } catch (error) {
    handleApiError(error, "add transfer recent destination");
  }
}
