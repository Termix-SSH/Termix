import type { FileProtocol, RemoteProtocolId } from "./lib/file-protocol";

/** One of this plugin's host settings, from the host payload. */
function fileManagerHostSetting<T>(
  host: object | null | undefined,
  key:
    | "enableFileManager"
    | "defaultPath"
    | "scpLegacy"
    | "enableFtp"
    | "ftpPort"
    | "ftpSecure"
    | "ftpAllowSelfSigned"
    | "enableWebdav"
    | "enableSmb",
  fallback: T,
): T {
  const settings = (
    host as { pluginSettings?: Record<string, Record<string, unknown>> } | null
  )?.pluginSettings;
  const value = settings?.["file-manager"]?.[key];
  return value === undefined || value === null || value === ""
    ? fallback
    : (value as T);
}

/**
 * The folder a new files tab opens in, or "" for the login's home folder.
 * Older versions saved "/" as everyone's default, so "/" means home too.
 */
export function hostStartPath(host: object | null | undefined): string {
  const path = fileManagerHostSetting<unknown>(host, "defaultPath", "");
  if (typeof path !== "string") return "";
  const trimmed = path.trim();
  return trimmed === "/" ? "" : trimmed;
}

/** Whether files can be browsed on a host: it needs SSH and the plugin on. */
export function canBrowseFiles(host: object | null | undefined): boolean {
  return (
    !!host &&
    (host as { enableSsh?: boolean }).enableSsh !== false &&
    fileManagerHostSetting(host, "enableFileManager", true)
  );
}

const ENABLE_KEY = {
  ftp: "enableFtp",
  webdav: "enableWebdav",
  smb: "enableSmb",
} as const;

/** The protocols other than SFTP switched on for a host, in a fixed order. */
function remoteProtocols(host: object | null | undefined): RemoteProtocolId[] {
  return (Object.keys(ENABLE_KEY) as RemoteProtocolId[]).filter(
    (id) =>
      fileManagerHostSetting<boolean>(host, ENABLE_KEY[id], false) === true,
  );
}

/** Every way the files tab can open a host, SFTP first. */
export function availableProtocols(
  host: object | null | undefined,
): FileProtocol[] {
  // A Quick Connect host opens only the protocol it was typed for.
  const quick = (host as { quickConnectLogin?: { protocol?: string } } | null)
    ?.quickConnectLogin?.protocol;
  if (quick && quick in ENABLE_KEY) return [quick as RemoteProtocolId];
  return [
    ...(canBrowseFiles(host) ? (["sftp"] as const) : []),
    ...remoteProtocols(host),
  ];
}

/** The protocol to use: the picked one when it is still on, else the first. */
export function fileProtocol(
  host: object | null | undefined,
  preferred?: FileProtocol | null,
): FileProtocol | null {
  const available = availableProtocols(host);
  if (preferred && available.includes(preferred)) return preferred;
  return available[0] ?? null;
}

/** Whether the files tab can open the host at all. */
export function canOpenFiles(host: object | null | undefined): boolean {
  return availableProtocols(host).length > 0;
}

/** The files session for a host: its id, or a Quick Connect tab's own id. */
export function filesSessionId(host: {
  id: number;
  quickConnectId?: string;
}): string {
  return host.quickConnectId ?? String(host.id);
}
