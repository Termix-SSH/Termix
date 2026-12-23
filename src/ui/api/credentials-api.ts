import { authApi, handleApiError, sshHostApi } from "@/main-axios";
import type { SSHFolder } from "@/types/index";
import type { CredentialHealth } from "@/types/credential-health";
import type { HostTestResult } from "@/api/ssh-host-management-api";
import { sshLogger } from "@/lib/frontend-logger";
import {
  getCachedSSHFolders,
  invalidateSSHFoldersCache,
  invalidateHostsAndStatusCaches,
} from "@/lib/hosts-request-cache";

export async function getCredentials(): Promise<
  Record<string, unknown>[] | Record<string, unknown>
> {
  try {
    const response = await authApi.get("/credentials");
    return response.data;
  } catch (error) {
    throw handleApiError(error, "fetch credentials");
  }
}

/** Weak keys and reused passwords among the user's own credentials. */
export async function getCredentialHealth(): Promise<CredentialHealth> {
  try {
    const response = await authApi.get("/credentials/health");
    return response.data;
  } catch (error) {
    throw handleApiError(error, "check credentials");
  }
}

export async function testCredentialOnHost(
  credentialId: number,
  hostId: number,
): Promise<HostTestResult | { ok: false; reason: "limited" }> {
  try {
    const response = await authApi.post(
      `/credentials/${credentialId}/test/${hostId}`,
    );
    return response.data;
  } catch (error) {
    const status = (error as { response?: { status?: number } })?.response
      ?.status;
    if (status === 429) return { ok: false, reason: "limited" };
    throw handleApiError(error, "test credential");
  }
}

export async function getCredentialDetails(
  credentialId: number,
): Promise<Record<string, unknown>> {
  try {
    const response = await authApi.get(`/credentials/${credentialId}`);
    return response.data;
  } catch (error) {
    throw handleApiError(error, "fetch credential details");
  }
}

export async function createCredential(
  credentialData: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  try {
    const response = await authApi.post("/credentials", credentialData);
    return response.data;
  } catch (error) {
    throw handleApiError(error, "create credential");
  }
}

export async function updateCredential(
  credentialId: number,
  credentialData: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  try {
    const response = await authApi.put(
      `/credentials/${credentialId}`,
      credentialData,
    );
    return response.data;
  } catch (error) {
    throw handleApiError(error, "update credential");
  }
}

export async function duplicateCredential(
  credentialId: number,
  data: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  try {
    const response = await authApi.post(
      `/credentials/${credentialId}/duplicate`,
      data,
    );
    return response.data;
  } catch (error) {
    throw handleApiError(error, "duplicate credential");
  }
}

export async function deleteCredential(
  credentialId: number,
  options: { forGood?: boolean } = {},
): Promise<{ trashId?: number | null }> {
  try {
    const response = await authApi.delete(`/credentials/${credentialId}`, {
      params: options.forGood ? { forGood: true } : undefined,
    });
    return response.data;
  } catch (error) {
    throw handleApiError(error, "delete credential");
  }
}

export async function getHostPassword(
  hostId: number,
  field: "password" | "sudoPassword" | "key" | "keyPassword" = "password",
  protocol?: string,
): Promise<string | null> {
  try {
    const query = protocol
      ? `protocol=${encodeURIComponent(protocol)}`
      : `field=${field}`;
    const response = await sshHostApi.get(
      `/db/host/${hostId}/password?${query}`,
    );
    return response.data?.value || null;
  } catch {
    return null;
  }
}

export async function renameFolder(
  oldName: string,
  newName: string,
): Promise<Record<string, unknown>> {
  try {
    const response = await authApi.put("/host/folders/rename", {
      oldName,
      newName,
    });
    invalidateSSHFoldersCache();
    return response.data;
  } catch (error) {
    handleApiError(error, "rename folder");
  }
}

export async function getSSHFolders(): Promise<SSHFolder[]> {
  try {
    sshLogger.info("Fetching SSH folders", {
      operation: "fetch_ssh_folders",
    });

    const folders = await getCachedSSHFolders(async () => {
      const response = await authApi.get("/host/folders");
      return response.data;
    });

    sshLogger.success("SSH folders fetched successfully", {
      operation: "fetch_ssh_folders",
      count: folders.length,
    });

    return folders;
  } catch (error) {
    sshLogger.error("Failed to fetch SSH folders", error, {
      operation: "fetch_ssh_folders",
    });
    handleApiError(error, "fetch SSH folders");
  }
}

export async function updateFolderMetadata(
  name: string,
  color?: string,
  icon?: string,
  credentialId?: number | null,
  localOnly?: boolean,
): Promise<void> {
  try {
    sshLogger.info("Updating folder metadata", {
      operation: "update_folder_metadata",
      name,
      color,
      icon,
      credentialId,
    });

    await authApi.put("/host/folders/metadata", {
      name,
      color,
      icon,
      credentialId,
      localOnly,
    });

    invalidateSSHFoldersCache();

    sshLogger.success("Folder metadata updated successfully", {
      operation: "update_folder_metadata",
      name,
    });
  } catch (error) {
    sshLogger.error("Failed to update folder metadata", error, {
      operation: "update_folder_metadata",
      name,
    });
    handleApiError(error, "update folder metadata");
  }
}

export async function reorderFolders(
  positions: { name: string; sortOrder: number }[],
): Promise<{ updated: number }> {
  try {
    const response = await authApi.put("/host/folders/reorder", {
      positions,
    });
    invalidateSSHFoldersCache();
    return response.data;
  } catch (error) {
    handleApiError(error, "reorder folders");
  }
}

export async function deleteAllHostsInFolder(
  folderName: string,
  options: { forGood?: boolean } = {},
): Promise<{ deletedCount: number; trashId?: number | null }> {
  try {
    sshLogger.info("Deleting all hosts in folder", {
      operation: "delete_folder_hosts",
      folderName,
    });

    const response = await authApi.delete(
      `/host/folders/${encodeURIComponent(folderName)}/hosts`,
      { params: options.forGood ? { forGood: true } : undefined },
    );

    invalidateHostsAndStatusCaches();

    sshLogger.success("All hosts in folder deleted successfully", {
      operation: "delete_folder_hosts",
      folderName,
      deletedCount: response.data.deletedCount,
    });

    return response.data;
  } catch (error) {
    sshLogger.error("Failed to delete hosts in folder", error, {
      operation: "delete_folder_hosts",
      folderName,
    });
    handleApiError(error, "delete hosts in folder");
  }
}

export async function renameCredentialFolder(
  oldName: string,
  newName: string,
): Promise<Record<string, unknown>> {
  try {
    const response = await authApi.put("/credentials/folders/rename", {
      oldName,
      newName,
    });
    invalidateSSHFoldersCache();
    return response.data;
  } catch (error) {
    throw handleApiError(error, "rename credential folder");
  }
}

export async function reorderCredentials(
  positions: { id: number; sortOrder: number }[],
): Promise<{ updated: number }> {
  try {
    const response = await authApi.put("/credentials/reorder", {
      positions,
    });
    return response.data;
  } catch (error) {
    handleApiError(error, "reorder credentials");
  }
}

/** Makes a host log in with a credential, clearing its own login. */
export async function applyCredentialToHost(
  credentialId: number,
  hostId: number,
): Promise<void> {
  try {
    await authApi.post(`/credentials/${credentialId}/apply-to-host/${hostId}`);
    invalidateHostsAndStatusCaches();
  } catch (error) {
    throw handleApiError(error, "apply credential");
  }
}

export type SshKeyKind = "ssh-ed25519" | "ssh-rsa" | "ecdsa-sha2-nistp256";

/** Makes a key pair on the server. Nothing is saved. */
export async function generateSshKey(options: {
  type: SshKeyKind;
  bits?: number;
  passphrase?: string;
  comment?: string;
}): Promise<{ privateKey: string; publicKey: string; keyType: SshKeyKind }> {
  try {
    const response = await authApi.post("/credentials/keys/generate", options);
    return response.data;
  } catch (error) {
    throw handleApiError(error, "generate key");
  }
}

/** The public key line of a private key, or null when it can't be read. */
export async function derivePublicKey(
  privateKey: string,
  passphrase?: string,
): Promise<string | null> {
  try {
    const response = await authApi.post("/credentials/keys/public", {
      privateKey,
      passphrase,
    });
    return response.data?.publicKey ?? null;
  } catch {
    return null;
  }
}

export type DeployKeyResult =
  { ok: true; added: boolean } | { ok: false; reason: string };

/** Adds a credential's public key to a host's authorized_keys. */
export async function deployCredentialKey(
  credentialId: number,
  hostId: number,
): Promise<DeployKeyResult> {
  try {
    const response = await authApi.post(`/credentials/${credentialId}/deploy`, {
      hostId,
    });
    return response.data;
  } catch (error) {
    const data = (error as { response?: { data?: { reason?: string } } })
      ?.response?.data;
    if (data?.reason) return { ok: false, reason: data.reason };
    throw handleApiError(error, "deploy key");
  }
}
