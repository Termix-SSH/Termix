import { authApi, handleApiError } from "@/main-axios";

/** Hosts with their folders, or credentials. */
export type TrashArea = "hosts" | "credentials";

/** What could not come back as it was. */
export type TrashNote =
  "parent" | "credential" | "jump" | "shares" | "parts" | "folder" | "secrets";

export interface TrashItem {
  id: number;
  kind: "host" | "folder" | "credential";
  name: string;
  detail: string | null;
  folder: string | null;
  deletedBy: string | null;
  deletedAt: string;
  expiresAt: string | null;
  /** How many hosts a folder took along. */
  hosts?: number;
}

const PATHS: Record<TrashArea, string> = {
  hosts: "/host/trash",
  credentials: "/credentials/trash",
};

export async function getTrash(
  area: TrashArea,
): Promise<{ days: number; items: TrashItem[] }> {
  try {
    return (await authApi.get(PATHS[area])).data;
  } catch (error) {
    throw handleApiError(error, "read the trash");
  }
}

export async function restoreTrash(
  area: TrashArea,
  id: number,
): Promise<{ name: string; notes: TrashNote[] }> {
  try {
    return (await authApi.post(`${PATHS[area]}/${id}/restore`)).data;
  } catch (error) {
    throw handleApiError(error, "restore from the trash");
  }
}

/** Deletes these for good, or everything without ids. */
export async function purgeTrash(
  area: TrashArea,
  ids?: number[],
): Promise<{ deleted: number }> {
  try {
    const query = ids ? `?ids=${ids.join(",")}` : "";
    return (await authApi.delete(`${PATHS[area]}${query}`)).data;
  } catch (error) {
    throw handleApiError(error, "delete from the trash");
  }
}

export interface TrashSettings {
  days: number;
  max: number;
}

export async function getTrashSettings(): Promise<TrashSettings> {
  try {
    return (await authApi.get("/host/trash/settings")).data;
  } catch (error) {
    throw handleApiError(error, "read the trash settings");
  }
}

export async function updateTrashSettings(
  days: number,
): Promise<TrashSettings> {
  try {
    return (await authApi.put("/host/trash/settings", { days })).data;
  } catch (error) {
    throw handleApiError(error, "save the trash settings");
  }
}
