import axios from "axios";
import { sshHostApi } from "@/main-axios";
import type {
  HostSourceInfo,
  HostSourceLink,
  SourceListing,
  SourceMessage,
  SourceOnGone,
  SourcePlacement,
  SourceTypeInfo,
} from "../../types/host-sources";

// HOST SOURCES
// ============================================================================

/** What the form sends, for a new source and a saved one. */
export interface HostSourceInput {
  type: string;
  name: string;
  config: Record<string, unknown>;
  authType: string;
  credentialId: number | null;
  username: string;
  folder: string;
  placement: SourcePlacement;
  keepInSync: boolean;
  intervalMinutes: number;
  onGone: SourceOnGone;
  /** Machines to import. Left out when the list was never read. */
  picks?: string[];
}

export async function getHostSourceTypes(): Promise<SourceTypeInfo[]> {
  return (await sshHostApi.get<{ types: SourceTypeInfo[] }>("/sources/types"))
    .data.types;
}

export async function getHostSources(): Promise<{
  linked: boolean;
  sources: HostSourceInfo[];
}> {
  return (await sshHostApi.get("/sources")).data;
}

export async function getSourceOfHost(
  hostId: number,
): Promise<HostSourceLink | null> {
  return (await sshHostApi.get(`/sources/of/${hostId}`)).data.source;
}

export async function previewHostSource(
  input: Pick<HostSourceInput, "type" | "name" | "config"> & { id?: number },
): Promise<SourceListing> {
  return (await sshHostApi.post("/sources/preview", input)).data;
}

export async function saveHostSource(
  id: number | null,
  input: HostSourceInput,
): Promise<HostSourceInfo> {
  const { data } =
    id === null
      ? await sshHostApi.post("/sources", input)
      : await sshHostApi.patch(`/sources/${id}`, input);
  return data.source;
}

export async function deleteHostSource(id: number): Promise<void> {
  await sshHostApi.delete(`/sources/${id}`);
}

export async function syncHostSource(id: number): Promise<void> {
  await sshHostApi.post(`/sources/${id}/sync`);
}

/** Why a source could not be read or saved, and the field it is about. */
export function hostSourceError(error: unknown): {
  message: SourceMessage | null;
  field: string | null;
} {
  const data = axios.isAxiosError(error)
    ? (error.response?.data as
        { message?: SourceMessage; field?: string } | undefined)
    : undefined;
  return {
    message: data?.message?.key ? data.message : null,
    field: data?.field ?? null,
  };
}
