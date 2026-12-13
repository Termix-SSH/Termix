import { getErrorMessage } from "../lib/error-message";
import { usernameFor } from "../lib/ask-username";
import axios from "axios";
import { asHttpError } from "../lib/http-error";
import {
  handleApiError,
  getFileManagerApiForSession,
  setSessionOrigin,
  clearSessionOrigin,
  setSessionProtocol,
  listHosts,
  canDownloadFromServer,
  downloadFromServer,
  isFtpSession,
} from "./client";
import { fileProtocol } from "../host-settings";
import { getPreferredProtocol } from "../lib/file-protocol";
import { createFrontendLogger } from "@/lib/frontend-logger";
import { resolveConnectionOrigin } from "@/lib/connection-origin";
import type { FileItem, SSHHost } from "../host-types";
import {
  getCachedFileList,
  getFileListEpoch,
} from "../lib/file-list-request-cache";
import {
  getCachedFileContent,
  invalidateCachedFileContent,
  type FileContentResult,
} from "../lib/file-content-request-cache";

const fileLogger = createFrontendLogger("FILE");

type ApiConnectionLog = {
  type: "info" | "success" | "warning" | "error";
  stage: string;
  message: string;
  details?: Record<string, unknown>;
};

type ConnectErrorResponse = {
  error?: string;
  message?: string;
  connectionLogs?: ApiConnectionLog[];
  requires_totp?: boolean;
  requires_browser_sign_in?: boolean;
  sessionId?: string;
  prompt?: string;
  url?: string;
  code?: string;
  label?: string;
  status?: string;
  reason?: string;
};

/**
 * The interactive-auth branches /connect can take before a session exists.
 * Callers switch on these, so they cannot stay behind Record<string, unknown>.
 */
export interface SSHConnectResult {
  success?: boolean;
  status?: string;
  reason?: "timeout" | "no_keyboard" | "auth_failed";
  requires_totp?: boolean;
  requires_browser_sign_in?: boolean;
  sessionId?: string;
  prompt?: string;
  url?: string;
  code?: string;
  label?: string;
}

function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.style.display = "none";

  document.body.appendChild(link);
  link.click();

  window.setTimeout(() => {
    link.remove();
    URL.revokeObjectURL(url);
  }, 1000);
}

// SSH FILE OPERATIONS
// ============================================================================

export async function connectSSH(
  sessionId: string,
  config: {
    hostId?: number;
    /** Names the host across a sync pair; hostId only names it locally. */
    syncId?: string | null;
    ip: string;
    port: number;
    username: string;
    password?: string;
    sshKey?: string;
    keyPassword?: string;
    authType?: string;
    credentialId?: number;
    userId?: string;
    forceKeyboardInteractive?: boolean;
    useSocks5?: boolean;
    socks5Host?: string;
    socks5Port?: number;
    socks5Username?: string;
    socks5Password?: string;
    socks5ProxyChain?: unknown;
    jumpHosts?: Array<{ hostId: number }>;
    /** The host's own choice; unset follows the desktop default. */
    connectionOrigin?: "local" | "remote" | null;
  },
): Promise<SSHConnectResult> {
  const { connectionOrigin, ...rest } = config;
  const body = { ...rest, username: usernameFor(sessionId, rest.username) };
  setSessionOrigin(
    sessionId,
    await resolveConnectionOrigin({ connectionOrigin }),
  );
  let protocol: string | null = null;
  try {
    const record = (await listHosts()).find(
      (h) => String(h.id) === String(body.hostId),
    );
    if (record) {
      protocol = fileProtocol(record, getPreferredProtocol(record.id));
    }
  } catch {
    // keep SFTP
  }
  const ftp = !!protocol && protocol !== "sftp";
  setSessionProtocol(sessionId, ftp ? protocol : null);
  try {
    const response = await getFileManagerApiForSession(sessionId).post(
      "/connect",
      ftp ? { sessionId, hostId: body.hostId } : { sessionId, ...body },
      { timeout: 120000 },
    );
    return response.data;
  } catch (error: unknown) {
    if (
      axios.isAxiosError<ConnectErrorResponse>(error) &&
      error.response?.data?.connectionLogs
    ) {
      const data = error.response.data;
      const errorWithLogs = new Error(
        data.error || data.message || error.message,
      );
      Object.assign(errorWithLogs, {
        connectionLogs: data.connectionLogs,
      });
      if (data.requires_totp) {
        Object.assign(errorWithLogs, {
          requires_totp: true,
          sessionId: data.sessionId,
          prompt: data.prompt,
        });
      }
      if (data.requires_browser_sign_in) {
        Object.assign(errorWithLogs, {
          requires_browser_sign_in: true,
          sessionId: data.sessionId,
          url: data.url,
          code: data.code,
          label: data.label,
        });
      }
      if (data.status === "auth_required") {
        Object.assign(errorWithLogs, {
          status: "auth_required",
          reason: data.reason,
        });
      }
      if (data.status === "host_key_changed") {
        Object.assign(errorWithLogs, {
          status: "host_key_changed",
          hostKey: data.reason,
        });
      }
      throw errorWithLogs;
    }
    handleApiError(error, "connect SSH");
  }
}

async function disconnectSSH(
  sessionId: string,
): Promise<Record<string, unknown>> {
  try {
    const response = await getFileManagerApiForSession(sessionId).post(
      "/disconnect",
      { sessionId },
    );
    return response.data;
  } catch (error) {
    handleApiError(error, "disconnect SSH");
  } finally {
    clearSessionOrigin(sessionId);
  }
}

export async function verifySSHTOTP(
  sessionId: string,
  totpCode: string,
): Promise<Record<string, unknown>> {
  try {
    const response = await getFileManagerApiForSession(sessionId).post(
      "/connect-totp",
      { sessionId, totpCode },
    );
    return response.data;
  } catch (error) {
    handleApiError(error, "verify SSH TOTP");
  }
}

export async function verifySSHBrowserSignIn(
  sessionId: string,
): Promise<Record<string, unknown>> {
  try {
    const response = await getFileManagerApiForSession(sessionId).post(
      "/connect-browser-sign-in",
      { sessionId },
    );
    return response.data;
  } catch (error) {
    handleApiError(error, "verify SSH browser sign-in");
  }
}

export async function getSSHStatus(
  sessionId: string,
): Promise<{ connected: boolean }> {
  try {
    const response = await getFileManagerApiForSession(sessionId).get(
      "/status",
      { params: { sessionId } },
    );
    return response.data;
  } catch (error) {
    handleApiError(error, "get SSH status");
  }
}

export async function keepSSHAlive(
  sessionId: string,
): Promise<Record<string, unknown>> {
  try {
    const response = await getFileManagerApiForSession(sessionId).post(
      "/keepalive",
      { sessionId },
    );
    return response.data;
  } catch (error) {
    handleApiError(error, "SSH keepalive");
  }
}

export async function listSSHFiles(
  sessionId: string,
  path: string,
  options: { force?: boolean; prefetch?: boolean } = {},
): Promise<{ files: FileItem[]; path: string }> {
  const epoch = getFileListEpoch(sessionId);
  const result = getCachedFileList(
    sessionId,
    path,
    async () => {
      try {
        const response = await getFileManagerApiForSession(sessionId).get(
          "/listFiles",
          {
            params: {
              sessionId,
              path,
              epoch: String(epoch),
              ...(options.force ? { force: true } : {}),
              ...(options.prefetch ? { prefetch: "true" } : {}),
            },
          },
        );
        return response.data || { files: [], path };
      } catch (error) {
        handleApiError(error, "list SSH files");
      }
    },
    options.force,
  );
  if (options.prefetch || options.force) return result;
  // A caller may have joined a speculative read that deliberately skipped sudo.
  return result.catch((error: unknown) => {
    const data = (
      error as { response?: { data?: { prefetchSkippedSudo?: boolean } } }
    ).response?.data;
    if (!data?.prefetchSkippedSudo) throw error;
    return listSSHFiles(sessionId, path, { force: true });
  });
}

export async function identifySSHSymlink(
  sessionId: string,
  path: string,
): Promise<{ path: string; target: string; type: "directory" | "file" }> {
  try {
    const response = await getFileManagerApiForSession(sessionId).get(
      "/identifySymlink",
      { params: { sessionId, path } },
    );
    return response.data;
  } catch (error) {
    handleApiError(error, "identify SSH symlink");
  }
}

export async function resolveSSHPath(
  sessionId: string,
  path: string,
): Promise<string> {
  try {
    const response = await getFileManagerApiForSession(sessionId).get(
      "/resolvePath",
      { params: { sessionId, path } },
    );
    return response.data?.resolvedPath || path;
  } catch {
    return path;
  }
}

export async function readSSHFile(
  sessionId: string,
  path: string,
  options: { force?: boolean } = {},
): Promise<FileContentResult> {
  return getCachedFileContent(
    sessionId,
    path,
    async () => {
      try {
        const response = await getFileManagerApiForSession(sessionId).get(
          "/readFile",
          { params: { sessionId, path } },
        );
        return response.data;
      } catch (error: unknown) {
        const httpError = asHttpError(error);
        if (httpError.response?.status === 404) {
          const customError = new Error("File not found");
          (
            customError as Error & {
              response?: unknown;
              isFileNotFound?: boolean;
            }
          ).response = httpError.response;
          (
            customError as Error & {
              response?: unknown;
              isFileNotFound?: boolean;
            }
          ).isFileNotFound = httpError.response.data?.fileNotFound || true;
          throw customError;
        }
        handleApiError(error, "read SSH file");
      }
    },
    options.force,
  );
}

export async function writeSSHFile(
  sessionId: string,
  path: string,
  content: string,
  hostId?: number,
  userId?: string,
): Promise<Record<string, unknown>> {
  try {
    const response = await getFileManagerApiForSession(sessionId).post(
      "/writeFile",
      { sessionId, path, content, hostId, userId },
    );

    if (
      response.data &&
      (response.data.message === "File written successfully" ||
        response.status === 200)
    ) {
      invalidateCachedFileContent(sessionId, path);
      return response.data;
    } else {
      throw new Error("File write operation did not return success status");
    }
  } catch (error) {
    handleApiError(error, "write SSH file");
  }
}

export async function uploadSSHFile(
  sessionId: string,
  path: string,
  fileName: string,
  file: File,
  hostId?: number,
  userId?: string,
  onChunkProgress?: (progress: {
    chunkIndex: number;
    totalChunks: number;
    bytesSent: number;
    totalBytes: number;
  }) => void,
  signal?: AbortSignal,
  overwrite = true,
  uploadRoot?: string,
): Promise<Record<string, unknown>> {
  // Browser-side safety: any single multipart body approaching 2^31 bytes (~2.14GB)
  // crashes the XHR/ArrayBuffer pipeline in both Chromium (Electron) and Firefox,
  // surfacing as "DOMException: File could not be read" inside FileManager-*.js.
  // For larger files we slice into <=8MB chunks and upload each one separately,
  // never materializing the whole file in JS memory.
  const CHUNK_THRESHOLD_BYTES = 1.5 * 1024 * 1024 * 1024; // 1.5 GiB
  const CHUNK_SIZE_BYTES = 8 * 1024 * 1024; // 8 MiB

  try {
    signal?.throwIfAborted();
    invalidateCachedFileContent(
      sessionId,
      `${path.replace(/\/+$/, "")}/${fileName}`,
    );
    if (file.size > CHUNK_THRESHOLD_BYTES) {
      const totalChunks = Math.ceil(file.size / CHUNK_SIZE_BYTES);
      fileLogger.info("Starting chunked upload", {
        operation: "file_upload_chunked_start",
        fileName,
        fileSize: file.size,
        totalChunks,
        chunkSize: CHUNK_SIZE_BYTES,
      });

      const remotePath = path.endsWith("/")
        ? `${path}${fileName}`
        : `${path}/${fileName}`;
      // A cancel between chunks leaves a partial file behind; remove it.
      let started = false;
      const removePartial = () =>
        started &&
        deleteSSHItem(sessionId, remotePath, false, hostId, userId, true).catch(
          () => {},
        );
      signal?.addEventListener("abort", removePartial, { once: true });

      let bytesSent = 0;
      try {
        for (let i = 0; i < totalChunks; i++) {
          signal?.throwIfAborted();
          const start = i * CHUNK_SIZE_BYTES;
          const end = Math.min(start + CHUNK_SIZE_BYTES, file.size);
          const chunkBlob = file.slice(start, end);

          const response = await getFileManagerApiForSession(sessionId).post(
            "/uploadFileChunk",
            chunkBlob,
            {
              params: {
                sessionId,
                path,
                fileName,
                offset: start,
                totalSize: file.size,
                overwrite,
                ...(uploadRoot ? { uploadRoot } : {}),
              },
              headers: { "Content-Type": "application/octet-stream" },
              timeout: 0,
              signal,
            },
          );

          started = true;
          bytesSent = end;
          onChunkProgress?.({
            chunkIndex: i,
            totalChunks,
            bytesSent,
            totalBytes: file.size,
          });

          if (i === totalChunks - 1) {
            fileLogger.success("Chunked upload completed", {
              operation: "file_upload_chunked_complete",
              fileName,
              fileSize: file.size,
              totalChunks,
            });
            return response.data;
          }
        }
      } finally {
        signal?.removeEventListener("abort", removePartial);
      }
      return { message: "File uploaded successfully", chunked: true };
    }

    const form = new FormData();
    form.append("sessionId", sessionId);
    form.append("path", path);
    form.append("overwrite", String(overwrite));
    if (uploadRoot) form.append("uploadRoot", uploadRoot);
    if (hostId !== undefined) form.append("hostId", String(hostId));
    if (userId !== undefined) form.append("userId", userId);
    form.append("file", file, fileName);

    const response = await getFileManagerApiForSession(sessionId).postForm(
      "/uploadFileStream",
      form,
      {
        timeout: 0,
        signal,
        onUploadProgress: (event) => {
          const totalBytes =
            typeof event.total === "number" && event.total > 0
              ? event.total
              : file.size;
          onChunkProgress?.({
            chunkIndex: 0,
            totalChunks: 1,
            bytesSent: Math.min(event.loaded, totalBytes),
            totalBytes,
          });
        },
      },
    );
    return response.data;
  } catch (error) {
    if (signal?.aborted) throw error;
    handleApiError(error, "upload SSH file");
  }
}

export interface DownloadedSSHFile {
  /** base64-encoded file contents */
  content: string;
  fileName: string;
  size: number;
  mimeType: string;
  path: string;
}

export async function downloadSSHFile(
  sessionId: string,
  filePath: string,
  hostId?: number,
  userId?: string,
): Promise<DownloadedSSHFile> {
  try {
    const response = await getFileManagerApiForSession(sessionId).post(
      "/downloadFile",
      {
        sessionId,
        path: filePath,
        hostId,
        userId,
      },
      { timeout: 0 },
    );
    return response.data;
  } catch (error) {
    handleApiError(error, "download SSH file");
  }
}

export interface DownloadProgressEvent {
  loaded: number;
  total?: number;
}

/**
 * Downloads a file. Returns "browser" when the browser took it over and shows
 * its own progress, "done" when the whole file came through here.
 */
export async function downloadSSHFileStream(
  sessionId: string,
  filePath: string,
  onProgress?: (event: DownloadProgressEvent) => void,
  signal?: AbortSignal,
): Promise<"browser" | "done"> {
  const fileName = filePath.split("/").pop() || "download";
  if (canDownloadFromServer(sessionId)) {
    if (!isFtpSession(sessionId)) {
      // Ask first, so a file only root can read still gets the sudo prompt.
      await getFileManagerApiForSession(sessionId).post("/downloadCheck", {
        sessionId,
        path: filePath,
      });
    }
    await downloadFromServer(sessionId, filePath, fileName);
    return "browser";
  }
  const response = await getFileManagerApiForSession(sessionId).post(
    "/downloadFileStream",
    { sessionId, path: filePath },
    {
      responseType: "blob",
      timeout: 0,
      signal,
      onDownloadProgress: onProgress
        ? (event) => onProgress({ loaded: event.loaded, total: event.total })
        : undefined,
    },
  );
  const blob = response.data as Blob;
  triggerBlobDownload(blob, fileName);
  return "done";
}

/**
 * Downloads a folder as a zip or tar.gz the host makes on the fly, the same
 * two ways as a file. Throws with code noArchiver when the host has neither.
 */
export async function downloadSSHFolder(
  sessionId: string,
  folderPath: string,
  onProgress?: (event: DownloadProgressEvent) => void,
  signal?: AbortSignal,
): Promise<"browser" | "done"> {
  const api = getFileManagerApiForSession(sessionId);
  const { data } = await api.post<{
    format: "zip" | "tar.gz";
    fileName: string;
  }>("/downloadFolderCheck", { sessionId, path: folderPath });
  if (canDownloadFromServer(sessionId)) {
    await downloadFromServer(
      sessionId,
      folderPath,
      data.fileName,
      "/downloadFolderStream",
      { format: data.format },
    );
    return "browser";
  }
  const response = await api.post(
    "/downloadFolderStream",
    { sessionId, path: folderPath, format: data.format },
    {
      responseType: "blob",
      timeout: 0,
      signal,
      onDownloadProgress: onProgress
        ? (event) => onProgress({ loaded: event.loaded, total: event.total })
        : undefined,
    },
  );
  triggerBlobDownload(response.data as Blob, data.fileName);
  return "done";
}

export async function createSSHFile(
  sessionId: string,
  path: string,
  fileName: string,
  content: string = "",
  hostId?: number,
  userId?: string,
): Promise<Record<string, unknown>> {
  try {
    const response = await getFileManagerApiForSession(sessionId).post(
      "/createFile",
      { sessionId, path, fileName, content, hostId, userId },
    );
    return response.data;
  } catch (error) {
    handleApiError(error, "create SSH file");
  }
}

export async function createSSHFolder(
  sessionId: string,
  path: string,
  folderName: string,
  hostId?: number,
  userId?: string,
  uploadRoot?: string,
): Promise<Record<string, unknown>> {
  try {
    const response = await getFileManagerApiForSession(sessionId).post(
      "/createFolder",
      { sessionId, path, folderName, hostId, userId, uploadRoot },
    );
    return response.data;
  } catch (error) {
    handleApiError(error, "create SSH folder");
  }
}

export async function deleteSSHItem(
  sessionId: string,
  path: string,
  isDirectory: boolean,
  hostId?: number,
  userId?: string,
  permanent = false,
): Promise<Record<string, unknown>> {
  try {
    const response = await getFileManagerApiForSession(sessionId).delete(
      "/deleteItem",
      {
        data: {
          sessionId,
          path,
          isDirectory,
          hostId,
          userId,
          permanent,
        },
      },
    );
    if (!isDirectory) invalidateCachedFileContent(sessionId, path);
    return response.data;
  } catch (error) {
    if (
      axios.isAxiosError(error) &&
      error.response?.data?.trashUnavailable === true
    ) {
      throw error;
    }
    handleApiError(error, "delete SSH item");
  }
}

export interface TrashBatchResult {
  path: string;
  error?: string;
  needsSudo?: boolean;
}

/** Moves paths to the trash (or deletes them permanently) in one request. */
export async function trashSSHItems(
  sessionId: string,
  paths: string[],
  opts: {
    permanent?: boolean;
    opId?: string;
    /** Paths that are directories; other permanent deletes never recurse. */
    directories?: string[];
  } = {},
): Promise<TrashBatchResult[]> {
  try {
    const response = await getFileManagerApiForSession(sessionId).post(
      "/deleteItems",
      { sessionId, paths, ...opts },
    );
    for (const p of paths) invalidateCachedFileContent(sessionId, p);
    // The server drops duplicate paths, so match by path, not position.
    const byPath = new Map<string, TrashBatchResult>(
      (response.data.results as TrashBatchResult[]).map((r) => [r.path, r]),
    );
    return paths.map(
      (p) => byPath.get(p) ?? { path: p, error: "No result from server" },
    );
  } catch (error) {
    if (
      axios.isAxiosError(error) &&
      error.response?.data?.trashUnavailable === true
    ) {
      throw error;
    }
    handleApiError(error, "delete SSH items");
  }
}

/** Tells the server to stop starting items for a bulk delete. */
export async function cancelDeleteItems(
  sessionId: string,
  opId: string,
): Promise<void> {
  await getFileManagerApiForSession(sessionId)
    .post("/deleteItems/cancel", { sessionId, opId })
    .catch(() => undefined);
}

export interface TrashItem {
  id: string;
  name: string;
  originalPath: string;
  isDirectory: boolean;
  deletedAt: string;
  size: number;
}

export async function getSSHTrash(sessionId: string): Promise<{
  items: TrashItem[];
  retentionDays: number;
  canManageRetention: boolean;
}> {
  try {
    const response = await getFileManagerApiForSession(sessionId).get(
      "/trash",
      { params: { sessionId } },
    );
    return response.data;
  } catch (error) {
    handleApiError(error, "list SSH trash");
  }
}

export async function restoreSSHTrashItem(sessionId: string, id: string) {
  try {
    const response = await getFileManagerApiForSession(sessionId).post(
      `/trash/${encodeURIComponent(id)}/restore`,
      { sessionId },
    );
    return response.data;
  } catch (error) {
    handleApiError(error, "restore SSH trash item");
  }
}

export async function permanentlyDeleteSSHTrashItem(
  sessionId: string,
  id: string,
) {
  try {
    await getFileManagerApiForSession(sessionId).delete(
      `/trash/${encodeURIComponent(id)}`,
      { data: { sessionId } },
    );
  } catch (error) {
    handleApiError(error, "permanently delete SSH trash item");
  }
}

export async function emptySSHTrash(sessionId: string) {
  try {
    await getFileManagerApiForSession(sessionId).delete("/trash", {
      data: { sessionId },
    });
  } catch (error) {
    handleApiError(error, "empty SSH trash");
  }
}

export async function updateSSHTrashRetention(
  sessionId: string,
  retentionDays: number,
) {
  try {
    await getFileManagerApiForSession(sessionId).put("/trash-retention", {
      retentionDays,
    });
  } catch (error) {
    handleApiError(error, "update SSH trash retention");
  }
}

export async function setSudoPassword(
  sessionId: string,
  password: string,
): Promise<void> {
  try {
    await getFileManagerApiForSession(sessionId).post("/sudo-password", {
      sessionId,
      password,
    });
  } catch (error) {
    handleApiError(error, "set sudo password");
  }
}

export interface CopySSHItemResult {
  message?: string;
  /** Set when the copy was renamed to avoid clobbering an existing entry. */
  uniqueName?: string;
  targetPath?: string;
}

export async function copySSHItem(
  sessionId: string,
  sourcePath: string,
  targetDir: string,
  hostId?: number,
  userId?: string,
  destination?: { name: string; overwrite: boolean },
): Promise<CopySSHItemResult> {
  try {
    if (destination)
      invalidateCachedFileContent(
        sessionId,
        `${targetDir.replace(/\/+$/, "")}/${destination.name}`,
      );
    const response = await getFileManagerApiForSession(sessionId).post(
      "/copyItem",
      {
        sessionId,
        sourcePath,
        targetDir,
        targetName: destination?.name,
        overwrite: destination?.overwrite === true,
        hostId,
        userId,
      },
      {
        timeout: 0,
      },
    );
    return response.data;
  } catch (error) {
    handleApiError(error, "copy SSH item");
  }
}

export async function renameSSHItem(
  sessionId: string,
  oldPath: string,
  newName: string,
  hostId?: number,
  userId?: string,
): Promise<Record<string, unknown>> {
  try {
    const response = await getFileManagerApiForSession(sessionId).put(
      "/renameItem",
      { sessionId, oldPath, newName, hostId, userId },
    );
    invalidateCachedFileContent(sessionId, oldPath);
    const separator = oldPath.lastIndexOf("/");
    const newPath = `${oldPath.slice(0, separator + 1)}${newName}`;
    invalidateCachedFileContent(sessionId, newPath);
    return response.data;
  } catch (error) {
    handleApiError(error, "rename SSH item");
  }
}

export async function moveSSHItem(
  sessionId: string,
  oldPath: string,
  newPath: string,
  hostId?: number,
  userId?: string,
  overwrite = false,
): Promise<Record<string, unknown>> {
  try {
    const response = await getFileManagerApiForSession(sessionId).put(
      "/moveItem",
      {
        sessionId,
        oldPath,
        newPath,
        overwrite,
        hostId,
        userId,
      },
      {
        timeout: 60000,
      },
    );
    invalidateCachedFileContent(sessionId, oldPath);
    invalidateCachedFileContent(sessionId, newPath);
    return response.data;
  } catch (error) {
    handleApiError(error, "move SSH item");
  }
}

export async function changeSSHPermissions(
  sessionId: string,
  path: string,
  permissions: string,
  hostId?: number,
  userId?: string,
): Promise<{ success: boolean; message: string }> {
  try {
    fileLogger.info("Changing SSH file permissions", {
      operation: "change_permissions",
      sessionId,
      path,
      permissions,
      hostId,
      userId,
    });

    const response = await getFileManagerApiForSession(sessionId).post(
      "/changePermissions",
      { sessionId, path, permissions, hostId, userId },
    );

    fileLogger.success("SSH file permissions changed successfully", {
      operation: "change_permissions",
      sessionId,
      path,
      permissions,
    });

    return response.data;
  } catch (error) {
    fileLogger.error("Failed to change SSH file permissions", error, {
      operation: "change_permissions",
      sessionId,
      path,
      permissions,
    });
    handleApiError(error, "change SSH permissions");
  }
}

export type ArchiveExtractionStatus = {
  status: "running" | "done" | "error";
  extracted?: number;
  total?: number;
  error?: string;
  extractPath: string;
};

/** Starts an extraction and returns at once; poll the status for progress. */
export async function startSSHArchiveExtraction(
  sessionId: string,
  archivePath: string,
  extractPath?: string,
): Promise<{ operationId: string; extractPath: string }> {
  try {
    const response = await getFileManagerApiForSession(sessionId).post(
      "/extractArchive/start",
      { sessionId, archivePath, extractPath },
    );
    return response.data;
  } catch (error) {
    handleApiError(error, "extract archive");
  }
}

export async function getSSHArchiveExtractionStatus(
  sessionId: string,
  operationId: string,
): Promise<ArchiveExtractionStatus> {
  try {
    const response = await getFileManagerApiForSession(sessionId).get(
      `/extractArchive/status/${encodeURIComponent(operationId)}`,
    );
    return response.data;
  } catch (error) {
    handleApiError(error, "get extract status");
  }
}

export async function compressSSHFiles(
  sessionId: string,
  paths: string[],
  archiveName: string,
  format?: string,
  hostId?: number,
  userId?: string,
): Promise<{ success: boolean; message: string; archivePath: string }> {
  try {
    fileLogger.info("Compressing files", {
      operation: "compress_files",
      sessionId,
      paths,
      archiveName,
      format,
      hostId,
      userId,
    });

    const response = await getFileManagerApiForSession(sessionId).post(
      "/compressFiles",
      {
        sessionId,
        paths,
        archiveName,
        format: format || "zip",
        hostId,
        userId,
      },
      { timeout: 0 },
    );

    fileLogger.success("Files compressed successfully", {
      operation: "compress_files",
      sessionId,
      paths,
      archivePath: response.data.archivePath,
    });

    return response.data;
  } catch (error) {
    fileLogger.error("Failed to compress files", error, {
      operation: "compress_files",
      sessionId,
      paths,
      archiveName,
      format,
    });
    handleApiError(error, "compress files");
  }
}

// ============================================================================

export type HostConnectionState =
  "disconnected" | "connecting" | "ready" | "auth_required" | "error";

export interface EnsureSSHSessionResult {
  state: HostConnectionState;
  sessionId?: string;
  error?: string;
}

export async function ensureSSHSessionForHost(
  host: SSHHost,
): Promise<EnsureSSHSessionResult> {
  const sessionId = host.id.toString();
  setSessionOrigin(
    sessionId,
    await resolveConnectionOrigin({ connectionOrigin: host.connectionOrigin }),
  );

  try {
    const status = await getSSHStatus(sessionId);
    if (status?.connected) {
      return { state: "ready", sessionId };
    }
  } catch {
    // not connected, fall through to connect
  }

  try {
    const result = await connectSSH(sessionId, {
      hostId: host.id,
      syncId: host.syncId ?? null,
      ip: host.ip,
      port: host.port,
      username: host.username,
      password: host.password,
      sshKey: host.key,
      keyPassword: host.keyPassword,
      authType: host.authType,
      credentialId: host.credentialId,
      userId: host.userId,
      forceKeyboardInteractive: host.forceKeyboardInteractive,
      jumpHosts: host.jumpHosts,
      connectionOrigin: host.connectionOrigin,
      useSocks5: host.useSocks5,
      socks5Host: host.socks5Host,
      socks5Port: host.socks5Port,
      socks5Username: host.socks5Username,
      socks5Password: host.socks5Password,
      socks5ProxyChain: host.socks5ProxyChain,
    });

    if (
      result?.requires_totp ||
      result?.requires_browser_sign_in ||
      result?.status === "auth_required"
    ) {
      return { state: "auth_required", sessionId };
    }

    return { state: "ready", sessionId };
  } catch (err) {
    const message = getErrorMessage(err, "Connection failed");
    return { state: "error", error: message };
  }
}

export interface BrowseSSHDirectoryResult {
  status: "ok" | "not_found" | "error";
  path: string;
  files: FileItem[];
}

export async function browseSSHDirectory(
  sessionId: string,
  path: string,
): Promise<BrowseSSHDirectoryResult> {
  try {
    const result = await listSSHFiles(sessionId, path);
    return {
      status: "ok",
      path: result.path,
      files: result.files,
    };
  } catch (err) {
    const status =
      (err as { response?: { status?: number } })?.response?.status === 404
        ? "not_found"
        : "error";
    return { status, path, files: [] };
  }
}
