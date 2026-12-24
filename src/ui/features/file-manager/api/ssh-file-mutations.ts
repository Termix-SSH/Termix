import { createFrontendLogger } from "@/lib/frontend-logger";
import axios from "axios";
import { invalidateCachedFileContent } from "../lib/file-content-request-cache";
import { getFileManagerApiForSession, handleApiError } from "./client";

const fileLogger = createFrontendLogger("FILE");

export async function createSSHFile(
  sessionId: string,
  path: string,
  fileName: string,
  content: string = "",
  hostId?: number,
  userId?: string,
): Promise<Record<string, unknown>> {
  try {
    const response = await getFileManagerApiForSession(sessionId).post<
      Record<string, unknown>
    >("/createFile", { sessionId, path, fileName, content, hostId, userId });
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
    const response = await getFileManagerApiForSession(sessionId).post<
      Record<string, unknown>
    >("/createFolder", {
      sessionId,
      path,
      folderName,
      hostId,
      userId,
      uploadRoot,
    });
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
    const response = await getFileManagerApiForSession(sessionId).delete<
      Record<string, unknown>
    >("/deleteItem", {
      data: {
        sessionId,
        path,
        isDirectory,
        hostId,
        userId,
        permanent,
      },
    });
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

interface TrashBatchResult {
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
    background?: boolean;
    /** Paths that are directories; other permanent deletes never recurse. */
    directories?: string[];
  } = {},
): Promise<TrashBatchResult[]> {
  try {
    const response = await getFileManagerApiForSession(sessionId).post<{
      results: TrashBatchResult[];
    }>("/deleteItems", { sessionId, paths, ...opts });
    for (const p of paths) invalidateCachedFileContent(sessionId, p);
    // The server drops duplicate paths, so match by path, not position.
    const byPath = new Map<string, TrashBatchResult>(
      response.data.results.map((r) => [r.path, r]),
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
    const response = await getFileManagerApiForSession(sessionId).get<{
      items: TrashItem[];
      retentionDays: number;
      canManageRetention: boolean;
    }>("/trash", { params: { sessionId } });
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

interface CopySSHItemResult {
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
    const response = await getFileManagerApiForSession(
      sessionId,
    ).post<CopySSHItemResult>(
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
    const response = await getFileManagerApiForSession(sessionId).put<
      Record<string, unknown>
    >("/renameItem", { sessionId, oldPath, newName, hostId, userId });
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
    const response = await getFileManagerApiForSession(sessionId).put<
      Record<string, unknown>
    >(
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

    const response = await getFileManagerApiForSession(sessionId).post<{
      success: boolean;
      message: string;
    }>("/changePermissions", { sessionId, path, permissions, hostId, userId });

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
    const response = await getFileManagerApiForSession(sessionId).post<{
      operationId: string;
      extractPath: string;
    }>("/extractArchive/start", { sessionId, archivePath, extractPath });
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
    const response = await getFileManagerApiForSession(
      sessionId,
    ).get<ArchiveExtractionStatus>(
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

    const response = await getFileManagerApiForSession(sessionId).post<{
      success: boolean;
      message: string;
      archivePath: string;
    }>(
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

export async function transferItemsOnHost(
  sessionId: string,
  operation: "copy" | "cut",
  directory: string,
  items: { source: string; name: string; overwrite: boolean }[],
) {
  const response = await getFileManagerApiForSession(sessionId).post<{
    results: boolean[];
  }>(
    "/transferItems",
    {
      sessionId,
      directory,
      operation: operation === "copy" ? "copy" : "move",
      items,
    },
    { timeout: 0 },
  );
  items.forEach((item, index) => {
    if (!response.data.results[index]) return;
    invalidateCachedFileContent(
      sessionId,
      directory.replace(/\/+$/, "") + "/" + item.name,
    );
    if (operation === "cut")
      invalidateCachedFileContent(sessionId, item.source);
  });
  return response.data.results;
}
