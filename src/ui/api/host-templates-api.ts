import { hostApi } from "@/api/client";
import type { HostTemplate } from "@/types/host-templates";

export async function getHostTemplates(): Promise<HostTemplate[]> {
  return (await hostApi.get<HostTemplate[]>("/templates")).data;
}

/** The server reads the setup from the host itself. */
export async function createHostTemplate(
  name: string,
  hostId: number,
): Promise<HostTemplate> {
  return (await hostApi.post<HostTemplate>("/templates", { name, hostId }))
    .data;
}

export async function renameHostTemplate(
  id: number,
  name: string,
): Promise<HostTemplate> {
  return (await hostApi.put<HostTemplate>(`/templates/${id}`, { name })).data;
}

export async function deleteHostTemplate(id: number): Promise<void> {
  await hostApi.delete(`/templates/${id}`);
}
