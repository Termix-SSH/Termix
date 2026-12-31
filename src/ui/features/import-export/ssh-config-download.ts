/** Saves an exported SSH config, zipped with its key files when it has any. */

export interface SshConfigExport {
  config: string;
  keys: Array<{ path: string; content: string }>;
  count: number;
}

/** Not "config", so unzipping into ~/.ssh never replaces the one there. */
export const SSH_CONFIG_NAME = "termix_config";

export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/** ssh refuses a key others can read, so the zip carries the file modes. */
export async function zipSshConfig(data: SshConfigExport): Promise<Uint8Array> {
  const JSZip = (await import("jszip")).default;
  const zip = new JSZip();
  zip.file(SSH_CONFIG_NAME, data.config, { unixPermissions: 0o600 });
  for (const key of data.keys) {
    zip.file(key.path, key.content, { unixPermissions: 0o600 });
  }
  return zip.generateAsync({ type: "uint8array", platform: "UNIX" });
}

export async function downloadSshConfig(data: SshConfigExport): Promise<void> {
  if (!data.keys.length) {
    downloadBlob(
      new Blob([data.config], { type: "application/octet-stream" }),
      SSH_CONFIG_NAME,
    );
    return;
  }
  const bytes = await zipSshConfig(data);
  downloadBlob(
    new Blob([bytes as BlobPart], { type: "application/zip" }),
    "termix-ssh-config.zip",
  );
}
