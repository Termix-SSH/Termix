import { handleApiError, sshHostApi } from "@/main-axios";
import type { BulkEditChanges, BulkEditResponse } from "@/types/bulk-edit";
import type { SSHHost, SSHHostData } from "@/types/index";
import type { SSHHostWithStatus } from "@/main-axios";
import {
  getCachedSSHHosts,
  invalidateHostsAndStatusCaches,
} from "@/lib/hosts-request-cache";

// SSH HOST MANAGEMENT
// ============================================================================

async function loadSSHHostsFromApi(): Promise<SSHHost[]> {
  const hostsResponse = await sshHostApi.get("/db/host");
  return Array.isArray(hostsResponse.data) ? hostsResponse.data : [];
}

/** Host config only. Live status comes from ServerStatusContext. */
export async function getSSHHosts(): Promise<SSHHostWithStatus[]> {
  try {
    const hosts = await getCachedSSHHosts(loadSSHHostsFromApi);
    return hosts.map((host) => ({ ...host, status: "unknown" }));
  } catch (error) {
    throw handleApiError(error, "fetch SSH hosts");
  }
}

export async function createSSHHost(hostData: SSHHostData): Promise<SSHHost> {
  try {
    if (hostData.authType === "key" && hostData.key instanceof File) {
      const formData = new FormData();
      formData.append("key", hostData.key);
      const dataWithoutFile = { ...hostData, key: undefined };
      formData.append("data", JSON.stringify(dataWithoutFile));
      const response = await sshHostApi.post("/db/host", formData, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      invalidateHostsAndStatusCaches();
      return response.data;
    }
    const response = await sshHostApi.post("/db/host", hostData);
    invalidateHostsAndStatusCaches();
    return response.data;
  } catch (error) {
    throw handleApiError(error, "create SSH host");
  }
}

export async function updateSSHHost(
  hostId: number,
  hostData: SSHHostData,
): Promise<SSHHost> {
  try {
    if (hostData.authType === "key" && hostData.key instanceof File) {
      const formData = new FormData();
      formData.append("key", hostData.key);
      const dataWithoutFile = { ...hostData, key: undefined };
      formData.append("data", JSON.stringify(dataWithoutFile));
      const response = await sshHostApi.put(`/db/host/${hostId}`, formData, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      invalidateHostsAndStatusCaches();
      return response.data;
    }
    const response = await sshHostApi.put(`/db/host/${hostId}`, hostData);
    invalidateHostsAndStatusCaches();
    return response.data;
  } catch (error) {
    throw handleApiError(error, "update SSH host");
  }
}

export async function bulkEditSSHHosts(
  hostIds: number[],
  changes: BulkEditChanges,
): Promise<BulkEditResponse> {
  try {
    const response = await sshHostApi.post("/bulk-edit", { hostIds, changes });
    invalidateHostsAndStatusCaches();
    return response.data;
  } catch (error) {
    handleApiError(error, "bulk edit SSH hosts");
  }
}

export async function bulkUpdateSSHHosts(
  hostIds: number[],
  updates: Record<string, unknown>,
): Promise<{ updated: number; failed: number; errors: string[] }> {
  try {
    const response = await sshHostApi.patch("/bulk-update", {
      hostIds,
      updates,
    });
    invalidateHostsAndStatusCaches();
    return response.data;
  } catch (error) {
    handleApiError(error, "bulk update SSH hosts");
  }
}

export interface DeviceLogin {
  credentialId: number | null;
  credentials: { id: number; name: string; username: string | null }[];
}

/** Desktop: a shared host's login kept on this device. */
export async function getHostDeviceAuth(
  hostId: number,
  protocol: string,
): Promise<DeviceLogin> {
  try {
    const response = await sshHostApi.get(
      `/db/host/${hostId}/device-auth/${encodeURIComponent(protocol)}`,
    );
    return response.data;
  } catch (error) {
    handleApiError(error, "load device login");
  }
}

export async function setHostDeviceAuth(
  hostId: number,
  protocol: string,
  credentialId: number | null,
): Promise<void> {
  try {
    await sshHostApi.put(
      `/db/host/${hostId}/device-auth/${encodeURIComponent(protocol)}`,
      { credentialId },
    );
  } catch (error) {
    handleApiError(error, "save device login");
  }
}

/** Desktop: a shared folder's login kept on this device. */
export async function getFolderDeviceAuth(
  folder: string,
  protocol: string,
): Promise<DeviceLogin> {
  try {
    const response = await sshHostApi.get(
      `/device-auth/folder/${encodeURIComponent(protocol)}`,
      { params: { folder } },
    );
    return response.data;
  } catch (error) {
    handleApiError(error, "load device login");
  }
}

export async function setFolderDeviceAuth(
  folder: string,
  protocol: string,
  credentialId: number | null,
): Promise<void> {
  try {
    await sshHostApi.put(
      `/device-auth/folder/${encodeURIComponent(protocol)}`,
      { folder, credentialId },
    );
  } catch (error) {
    handleApiError(error, "save device login");
  }
}

export interface HostPolicy {
  manualCreate: boolean;
  /** The plugin that manages hosts, when hosts can't be added by hand. */
  blockedBy?: string;
  /** False when an admin turned off saving passwords and keys. */
  credentialStorage?: boolean;
}

export async function getHostPolicy(): Promise<HostPolicy> {
  try {
    const response = await sshHostApi.get("/policy");
    return response.data;
  } catch (error) {
    handleApiError(error, "load host policy");
  }
}

export async function reorderSSHHosts(
  positions: { id: number; sortOrder: number }[],
): Promise<{ updated: number }> {
  try {
    const response = await sshHostApi.put("/reorder", { positions });
    invalidateHostsAndStatusCaches();
    return response.data;
  } catch (error) {
    handleApiError(error, "reorder SSH hosts");
  }
}

/** Into the trash, unless forGood. trashId says where it went. */
export async function deleteSSHHost(
  hostId: number,
  options: { forGood?: boolean } = {},
): Promise<{ trashId?: number | null }> {
  try {
    const response = await sshHostApi.delete(`/db/host/${hostId}`, {
      params: options.forGood ? { forGood: true } : undefined,
    });
    invalidateHostsAndStatusCaches();
    return response.data;
  } catch (error) {
    handleApiError(error, "delete SSH host");
  }
}

// ============================================================================
// PROXY CONNECTIVITY TEST
// ============================================================================
// ============================================================================

export type HostTestResult =
  | { ok: true }
  | {
      ok: false;
      reason:
        | "auth"
        | "refused"
        | "timeout"
        | "dns"
        | "unreachable"
        | "host-key"
        | "new-key"
        | "jump-host"
        | "other";
    };

/**
 * Logs in once with these values and hangs up. A saved host's stored
 * secrets are used for any value left out.
 */
export async function testHostConnection(
  hostId: number | null,
  values: Record<string, unknown>,
): Promise<HostTestResult> {
  const path = hostId === null ? "/db/host/test" : `/db/host/${hostId}/test`;
  const response = await sshHostApi.post(path, values);
  return response.data as HostTestResult;
}
