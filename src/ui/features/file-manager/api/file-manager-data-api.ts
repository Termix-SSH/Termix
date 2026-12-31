import { fileManagerApi, handleApiError } from "./client";

/** Row shape shared by the recent / pinned / shortcut list endpoints. */
interface FileManagerEntry {
  id: number;
  name: string;
  path: string;
  lastOpened?: string;
  [key: string]: unknown;
}

// FILE MANAGER DATA
// ============================================================================

export async function getRecentFiles(
  hostId: number,
): Promise<FileManagerEntry[]> {
  try {
    const response = await fileManagerApi().get<FileManagerEntry[]>("/recent", {
      params: { hostId },
    });
    return response.data;
  } catch (error) {
    handleApiError(error, "get recent files");
  }
}

export async function addRecentFile(
  hostId: number,
  path: string,
  name?: string,
): Promise<Record<string, unknown>> {
  try {
    const response = await fileManagerApi().post<Record<string, unknown>>(
      "/recent",
      {
        hostId,
        path,
        name,
      },
    );
    return response.data;
  } catch (error) {
    handleApiError(error, "add recent file");
  }
}

export async function removeRecentFile(
  hostId: number,
  path: string,
): Promise<Record<string, unknown>> {
  try {
    const response = await fileManagerApi().delete<Record<string, unknown>>(
      "/recent",
      {
        data: { hostId, path },
      },
    );
    return response.data;
  } catch (error) {
    handleApiError(error, "remove recent file");
  }
}

export async function getPinnedFiles(
  hostId: number,
): Promise<FileManagerEntry[]> {
  try {
    const response = await fileManagerApi().get<FileManagerEntry[]>("/pinned", {
      params: { hostId },
    });
    return response.data;
  } catch (error) {
    handleApiError(error, "get pinned files");
  }
}

export async function addPinnedFile(
  hostId: number,
  path: string,
  name?: string,
): Promise<Record<string, unknown>> {
  try {
    const response = await fileManagerApi().post<Record<string, unknown>>(
      "/pinned",
      {
        hostId,
        path,
        name,
      },
    );
    return response.data;
  } catch (error) {
    handleApiError(error, "add pinned file");
  }
}

export async function removePinnedFile(
  hostId: number,
  path: string,
): Promise<Record<string, unknown>> {
  try {
    const response = await fileManagerApi().delete<Record<string, unknown>>(
      "/pinned",
      {
        data: { hostId, path },
      },
    );
    return response.data;
  } catch (error) {
    handleApiError(error, "remove pinned file");
  }
}

export async function getFolderShortcuts(
  hostId: number,
): Promise<FileManagerEntry[]> {
  try {
    const response = await fileManagerApi().get<FileManagerEntry[]>(
      "/shortcuts",
      {
        params: { hostId },
      },
    );
    return response.data;
  } catch (error) {
    handleApiError(error, "get folder shortcuts");
  }
}

export async function addFolderShortcut(
  hostId: number,
  path: string,
  name?: string,
): Promise<Record<string, unknown>> {
  try {
    const response = await fileManagerApi().post<Record<string, unknown>>(
      "/shortcuts",
      {
        hostId,
        path,
        name,
      },
    );
    return response.data;
  } catch (error) {
    handleApiError(error, "add folder shortcut");
  }
}

export async function removeFolderShortcut(
  hostId: number,
  path: string,
): Promise<Record<string, unknown>> {
  try {
    const response = await fileManagerApi().delete<Record<string, unknown>>(
      "/shortcuts",
      {
        data: { hostId, path },
      },
    );
    return response.data;
  } catch (error) {
    handleApiError(error, "remove folder shortcut");
  }
}

// ============================================================================
