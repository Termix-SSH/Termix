import { sshLogger } from "../logging/logger.js";
import { parseKeyForStorage } from "./stored-ssh-key.js";
import { sshOptionsForWrite } from "./ssh-options.js";
import { checkCustomFields } from "../../types/custom-fields.js";
import {
  applyHostKeyTypeUpdate,
  impliedSshAuthType,
  keepsStoredSshAuth,
  normalizeHostLookFields,
  normalizeProtocolEnableFields,
} from "./host-normalizers.js";
import {
  firstProtocolUsername,
  type readProtocolAuthPayload,
} from "./protocol-auth/protocol-auth.js";

type ProtocolAuthPatch = ReturnType<typeof readProtocolAuthPayload>;

type BuiltColumns =
  { columns: Record<string, unknown>; authType: unknown } | { error: string };

function jsonColumn(value: unknown): string | null {
  return value ? JSON.stringify(value) : null;
}

const NO_KEY = { key: null, keyPassword: null, keyType: null };

/** Switches a client may leave out, which keeps what is stored. */
function switchesIn(hostData: Record<string, unknown>) {
  const { localOnly, careful } = hostData;
  return {
    ...(typeof localOnly === "boolean" ? { localOnly } : {}),
    ...(typeof careful === "boolean" ? { careful } : {}),
  };
}

function proxyColumns(hostData: Record<string, unknown>) {
  return {
    useSocks5: hostData.useSocks5 ? 1 : 0,
    socks5Host: hostData.socks5Host || null,
    socks5Port: hostData.socks5Port || null,
    socks5Username: hostData.socks5Username || null,
    socks5Password: hostData.socks5Password || null,
    socks5ProxyChain: jsonColumn(hostData.socks5ProxyChain),
  };
}

/** What a new host and an edit read from the request body in the same way. */
function commonColumns(
  hostData: Record<string, unknown>,
  protocolAuthPatch: ProtocolAuthPatch,
): { columns: Record<string, unknown> } | { error: string } {
  const { ip, port, tags, jumpHosts, connectionOrigin } = hostData;
  const username =
    hostData.username || firstProtocolUsername(protocolAuthPatch);
  const custom = customFieldColumn(hostData.customFields);
  if (custom.error !== undefined) return { error: custom.error };

  return {
    columns: {
      connectionType: hostData.connectionType || "ssh",
      name: hostData.name || (username ? `${username}@${ip}` : String(ip)),
      tags: Array.isArray(tags) ? tags.join(",") : tags || "",
      ip,
      port,
      username,
      shareSshAuth: hostData.shareSshAuth === true ? 1 : 0,
      credentialId: hostData.credentialId || null,
      overrideCredentialUsername: hostData.overrideCredentialUsername ? 1 : 0,
      pin: hostData.pin ? 1 : 0,
      jumpHosts: Array.isArray(jumpHosts) ? JSON.stringify(jumpHosts) : null,
      statusCheckEnabled: hostData.statusCheckEnabled === false ? 0 : 1,
      statusCheckInterval: normalizeStatusInterval(
        hostData.statusCheckInterval,
      ),
      forceKeyboardInteractive: String(!!hostData.forceKeyboardInteractive),
      notes: hostData.notes || null,
      ...proxyColumns(hostData),
      connectionOrigin:
        connectionOrigin === "local" || connectionOrigin === "remote"
          ? connectionOrigin
          : null,
      ...switchesIn(hostData),
      portKnockSequence: jsonColumn(hostData.portKnockSequence),
      ...normalizeProtocolEnableFields(hostData),
      ...normalizeHostLookFields(hostData),
      sshPort: hostData.sshPort || port || 22,
      // Left out by older apps, so an edit keeps the stored fields.
      ...(custom.value === undefined ? {} : { customFields: custom.value }),
    },
  };
}

/** Why a sent key can't be stored, null when it can or none was sent. */
function keyProblem(
  hostData: Record<string, unknown>,
  context: Record<string, unknown>,
): string | null {
  const { key, keyPassword, name, ip, port } = hostData;
  if (!key || typeof key !== "string") return null;
  const checked = parseKeyForStorage(
    key,
    typeof keyPassword === "string" ? keyPassword : undefined,
  );
  if (checked.success) return null;
  sshLogger.warn("SSH key validation failed", {
    ...context,
    name,
    ip,
    port,
    error: checked.error,
  });
  return `Invalid SSH key: ${checked.error || "Unable to parse key"}`;
}

/** The ssh_data columns for a new host, from the request body. */
export function newHostColumns(
  userId: string,
  hostData: Record<string, unknown>,
  validatedParentHostId: number | null,
  protocolAuthPatch: ProtocolAuthPatch,
): BuiltColumns {
  const { password, sshOptions, terminalConfig } = hostData;
  const isSsh = (hostData.connectionType || "ssh") === "ssh";
  const authType =
    hostData.authType ||
    hostData.authMethod ||
    (isSsh ? impliedSshAuthType(hostData) : "password");

  const common = commonColumns(hostData, protocolAuthPatch);
  if ("error" in common) return common;
  const columns: Record<string, unknown> = {
    ...common.columns,
    userId,
    // In a folder or nested under a parent host, never both.
    folder: validatedParentHostId ? null : hostData.folder || null,
    parentHostId: validatedParentHostId,
    authType,
    sshOptions: sshOptionsForWrite({ sshOptions, terminalConfig }) ?? null,
    sudoPassword: hostData.sudoPassword || null,
  };

  if (isSsh && authType === "key") {
    const error = keyProblem(hostData, { operation: "host_create", userId });
    if (error) return { error };
    columns.key = hostData.key || null;
    columns.keyPassword = hostData.keyPassword || null;
    columns.keyType = hostData.keyType;
    columns.password = password || null;
  } else {
    // A host whose main protocol is a plugin's keeps any password it is given.
    const takesPassword =
      !isSsh || authType === "password" || authType === "credential";
    columns.password = (takesPassword && password) || null;
    Object.assign(columns, NO_KEY);
  }
  return { columns, authType };
}

/** The ssh_data columns an edit changes, from the request body. */
export function editedHostColumns(
  userId: string,
  hostId: string,
  hostData: Record<string, unknown>,
  validatedParentHostId: number | null | undefined,
  protocolAuthPatch: ProtocolAuthPatch,
): BuiltColumns {
  const {
    folder,
    password,
    key,
    keyPassword,
    sudoPassword,
    sshOptions,
    terminalConfig,
  } = hostData;
  const isSsh = (hostData.connectionType || "ssh") === "ssh";
  const authType = hostData.authType || hostData.authMethod;

  const common = commonColumns(hostData, protocolAuthPatch);
  if ("error" in common) return common;
  const columns: Record<string, unknown> = {
    ...common.columns,
    folder: validatedParentHostId ? null : folder,
    authType,
  };
  const nextSshOptions = sshOptionsForWrite({ sshOptions, terminalConfig });
  if (nextSshOptions !== undefined) columns.sshOptions = nextSshOptions;
  // The editor leaves sudoPassword out when the user did not touch it.
  if (sudoPassword !== undefined) columns.sudoPassword = sudoPassword || null;

  // A host whose main protocol is a plugin's keeps any password it is given.
  if (!isSsh || authType === "password") {
    if (password) columns.password = password;
    Object.assign(columns, NO_KEY);
  } else if (authType === "key") {
    const error = keyProblem(hostData, {
      operation: "host_update",
      hostId: parseInt(hostId),
      userId,
    });
    if (error) return { error };
    if (key && typeof key === "string") columns.key = key;
    if (keyPassword !== undefined) columns.keyPassword = keyPassword || null;
    applyHostKeyTypeUpdate(columns, hostData.keyType);
    columns.password = password || null;
  } else if (!keepsStoredSshAuth(authType)) {
    columns.password = (authType === "credential" && password) || null;
    Object.assign(columns, NO_KEY);
  }

  if (validatedParentHostId !== undefined) {
    columns.parentHostId = validatedParentHostId;
  } else if (folder !== undefined) {
    // Placed in a folder, or moved back to the root: no longer nested.
    columns.parentHostId = null;
  }
  return { columns, authType };
}

/** Seconds between status checks, or null to follow the global setting. */
function normalizeStatusInterval(value: unknown): number | null {
  const seconds = Number(value);
  if (value === null || value === undefined || value === "") return null;
  return Number.isInteger(seconds) && seconds >= 5 && seconds <= 86400
    ? seconds
    : null;
}

/** The custom_fields value to write, undefined when the request says nothing. */
function customFieldColumn(input: unknown): {
  value?: string | null;
  error?: string;
} {
  if (input === undefined) return {};
  const checked = checkCustomFields(input);
  if ("problem" in checked) {
    return { error: `Invalid custom fields: ${checked.problem}` };
  }
  return {
    value: checked.fields.length > 0 ? JSON.stringify(checked.fields) : null,
  };
}
