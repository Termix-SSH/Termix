import { authApi, handleApiError } from "@/api/client";

export interface DiskSpace {
  freeBytes: number | null;
  totalBytes: number | null;
  level: "ok" | "low" | "full";
}

export async function getDiskSpace(): Promise<DiskSpace> {
  try {
    const response = await authApi.get("/database/disk-space");
    return response.data;
  } catch (error) {
    throw handleApiError(error, "read disk space");
  }
}
