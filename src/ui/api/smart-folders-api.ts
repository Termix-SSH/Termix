import { hostApi } from "@/main-axios";
import type { SmartFolder, SmartFolderRules } from "@/types/smart-folders";

export interface HostUsage {
  hostId: number;
  lastUsedAt: string | null;
  os: string | null;
}

export async function getSmartFolders(): Promise<SmartFolder[]> {
  return (await hostApi.get<SmartFolder[]>("/smart-folders")).data;
}

export async function saveSmartFolder(
  id: number | null,
  folder: { name: string; rules: SmartFolderRules },
): Promise<SmartFolder> {
  const response =
    id === null
      ? await hostApi.post<SmartFolder>("/smart-folders", folder)
      : await hostApi.put<SmartFolder>(`/smart-folders/${id}`, folder);
  return response.data;
}

export async function deleteSmartFolder(id: number): Promise<void> {
  await hostApi.delete(`/smart-folders/${id}`);
}

export async function getHostUsage(): Promise<HostUsage[]> {
  return (await hostApi.get<HostUsage[]>("/usage")).data;
}

export async function recordHostOsOnServer(
  hostId: number | string,
  os: string,
): Promise<void> {
  await hostApi.put(`/usage/${hostId}`, { os });
}
