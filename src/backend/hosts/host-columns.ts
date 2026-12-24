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

/** The ssh_data columns for a new host, from the request body. */
export function newHostColumns(
  userId: string,
  hostData: Record<string, unknown>,
  validatedParentHostId: number | null,
  protocolAuthPatch: ProtocolAuthPatch,
): { columns: Record<string, unknown>; authType: unknown } | { error: string } {
  const {
    connectionType,
    name,
    folder,
    tags,
    ip,
    port,
    username,
    password,
    authMethod,
    authType,
    shareSshAuth,
    credentialId,
    key,
    keyPassword,
    keyType,
    sudoPassword,
    pin,
    jumpHosts,
    statusCheckEnabled,
    statusCheckInterval,
    terminalConfig,
    sshOptions,
    forceKeyboardInteractive,
    notes,
    useSocks5,
    socks5Host,
    socks5Port,
    socks5Username,
    socks5Password,
    socks5ProxyChain,
    connectionOrigin,
    localOnly,
    portKnockSequence,
    overrideCredentialUsername,
    sshPort,
  } = hostData;
  const effectiveConnectionType = connectionType || "ssh";
  const effectiveAuthType =
    authType ||
    authMethod ||
    (effectiveConnectionType !== "ssh"
      ? "password"
      : impliedSshAuthType(hostData));
  const effectiveUsername =
    username || firstProtocolUsername(protocolAuthPatch);
  const effectiveName =
    name || (effectiveUsername ? `${effectiveUsername}@${ip}` : String(ip));
  const sshDataObj: Record<string, unknown> = {
    userId: userId,
    connectionType: effectiveConnectionType,
    name: effectiveName,
    // A host is either placed in a folder or nested under a parent host,
    // never both -- setting one clears the other.
    folder: validatedParentHostId ? null : folder || null,
    parentHostId: validatedParentHostId,
    tags: Array.isArray(tags) ? tags.join(",") : tags || "",
    ip,
    port,
    username: effectiveUsername,
    authType: effectiveAuthType,
    shareSshAuth: shareSshAuth === true ? 1 : 0,
    credentialId: credentialId || null,
    overrideCredentialUsername: overrideCredentialUsername ? 1 : 0,
    pin: pin ? 1 : 0,
    jumpHosts: Array.isArray(jumpHosts) ? JSON.stringify(jumpHosts) : null,
    statusCheckEnabled: statusCheckEnabled === false ? 0 : 1,
    statusCheckInterval: normalizeStatusInterval(statusCheckInterval),
    sshOptions: sshOptionsForWrite({ sshOptions, terminalConfig }) ?? null,
    forceKeyboardInteractive: forceKeyboardInteractive ? "true" : "false",
    notes: notes || null,
    sudoPassword: sudoPassword || null,
    useSocks5: useSocks5 ? 1 : 0,
    socks5Host: socks5Host || null,
    socks5Port: socks5Port || null,
    socks5Username: socks5Username || null,
    socks5Password: socks5Password || null,
    socks5ProxyChain: socks5ProxyChain
      ? JSON.stringify(socks5ProxyChain)
      : null,
    connectionOrigin:
      connectionOrigin === "local" || connectionOrigin === "remote"
        ? connectionOrigin
        : null,
    ...(typeof localOnly === "boolean" ? { localOnly } : {}),
    portKnockSequence: portKnockSequence
      ? JSON.stringify(portKnockSequence)
      : null,
    ...normalizeProtocolEnableFields(hostData),
    ...normalizeHostLookFields(hostData),
    sshPort: sshPort || port || 22,
  };

  const custom = customFieldColumn(hostData.customFields);
  if (custom.error !== undefined) return { error: custom.error };
  if (custom.value !== undefined) sshDataObj.customFields = custom.value;

  // A host whose main protocol is a plugin's keeps any password it is given.
  if (effectiveConnectionType !== "ssh") {
    sshDataObj.password = password || null;
    sshDataObj.key = null;
    sshDataObj.keyPassword = null;
    sshDataObj.keyType = null;
  } else if (effectiveAuthType === "password") {
    sshDataObj.password = password || null;
    sshDataObj.key = null;
    sshDataObj.keyPassword = null;
    sshDataObj.keyType = null;
  } else if (effectiveAuthType === "key") {
    if (key && typeof key === "string") {
      const keyValidation = parseKeyForStorage(
        key,
        typeof keyPassword === "string" ? keyPassword : undefined,
      );
      if (!keyValidation.success) {
        sshLogger.warn("SSH key validation failed", {
          operation: "host_create",
          userId,
          name,
          ip,
          port,
          error: keyValidation.error,
        });
        return {
          error: `Invalid SSH key: ${keyValidation.error || "Unable to parse key"}`,
        };
      }
    }

    sshDataObj.key = key || null;
    sshDataObj.keyPassword = keyPassword || null;
    sshDataObj.keyType = keyType;
    sshDataObj.password = password || null;
  } else if (effectiveAuthType === "credential") {
    sshDataObj.password = password || null;
    sshDataObj.key = null;
    sshDataObj.keyPassword = null;
    sshDataObj.keyType = null;
  } else if (effectiveAuthType === "agent") {
    sshDataObj.password = null;
    sshDataObj.key = null;
    sshDataObj.keyPassword = null;
    sshDataObj.keyType = null;
  } else {
    sshDataObj.password = null;
    sshDataObj.key = null;
    sshDataObj.keyPassword = null;
    sshDataObj.keyType = null;
  }

  return { columns: sshDataObj, authType: effectiveAuthType };
}

/** The ssh_data columns an edit changes, from the request body. */
export function editedHostColumns(
  userId: string,
  hostId: string,
  hostData: Record<string, unknown>,
  validatedParentHostId: number | null | undefined,
  protocolAuthPatch: ProtocolAuthPatch,
): { columns: Record<string, unknown>; authType: unknown } | { error: string } {
  const {
    connectionType,
    name,
    folder,
    tags,
    ip,
    port,
    username,
    password,
    authMethod,
    authType,
    shareSshAuth,
    credentialId,
    key,
    keyPassword,
    keyType,
    sudoPassword,
    pin,
    jumpHosts,
    statusCheckEnabled,
    statusCheckInterval,
    terminalConfig,
    sshOptions,
    forceKeyboardInteractive,
    notes,
    useSocks5,
    socks5Host,
    socks5Port,
    socks5Username,
    socks5Password,
    socks5ProxyChain,
    connectionOrigin,
    localOnly,
    portKnockSequence,
    overrideCredentialUsername,
    sshPort,
  } = hostData;
  const effectiveAuthType = authType || authMethod;
  const effectiveUsername =
    username || firstProtocolUsername(protocolAuthPatch);
  const effectiveName =
    name || (effectiveUsername ? `${effectiveUsername}@${ip}` : String(ip));
  const sshDataObj: Record<string, unknown> = {
    connectionType: connectionType || "ssh",
    name: effectiveName,
    // A host is either placed in a folder or nested under a parent host,
    // never both. When the caller is assigning a parent, clear folder;
    // when the caller is assigning a folder, clear parentHostId.
    folder: validatedParentHostId ? null : folder,
    tags: Array.isArray(tags) ? tags.join(",") : tags || "",
    ip,
    port,
    username: effectiveUsername,
    authType: effectiveAuthType,
    shareSshAuth: shareSshAuth === true ? 1 : 0,
    credentialId: credentialId || null,
    overrideCredentialUsername: overrideCredentialUsername ? 1 : 0,
    pin: pin ? 1 : 0,
    jumpHosts: Array.isArray(jumpHosts) ? JSON.stringify(jumpHosts) : null,
    statusCheckEnabled: statusCheckEnabled === false ? 0 : 1,
    statusCheckInterval: normalizeStatusInterval(statusCheckInterval),
    forceKeyboardInteractive: forceKeyboardInteractive ? "true" : "false",
    notes: notes || null,
    useSocks5: useSocks5 ? 1 : 0,
    socks5Host: socks5Host || null,
    socks5Port: socks5Port || null,
    socks5Username: socks5Username || null,
    socks5Password: socks5Password || null,
    socks5ProxyChain: socks5ProxyChain
      ? JSON.stringify(socks5ProxyChain)
      : null,
    connectionOrigin:
      connectionOrigin === "local" || connectionOrigin === "remote"
        ? connectionOrigin
        : null,
    ...(typeof localOnly === "boolean" ? { localOnly } : {}),
    portKnockSequence: portKnockSequence
      ? JSON.stringify(portKnockSequence)
      : null,
    ...normalizeProtocolEnableFields(hostData),
    ...normalizeHostLookFields(hostData),
    sshPort: sshPort || port || 22,
  };

  // Left out by older apps, so the stored fields stay.
  const custom = customFieldColumn(hostData.customFields);
  if (custom.error !== undefined) return { error: custom.error };
  if (custom.value !== undefined) sshDataObj.customFields = custom.value;
  const nextSshOptions = sshOptionsForWrite({ sshOptions, terminalConfig });
  if (nextSshOptions !== undefined) sshDataObj.sshOptions = nextSshOptions;
  // The editor leaves sudoPassword out when the user did not touch it.
  if (sudoPassword !== undefined) {
    sshDataObj.sudoPassword = sudoPassword || null;
  }

  // A host whose main protocol is a plugin's keeps any password it is given.
  if ((connectionType || "ssh") !== "ssh") {
    if (password) {
      sshDataObj.password = password;
    }
    sshDataObj.key = null;
    sshDataObj.keyPassword = null;
    sshDataObj.keyType = null;
  } else if (keepsStoredSshAuth(effectiveAuthType)) {
    // The update says nothing about authentication.
  } else if (effectiveAuthType === "password") {
    if (password) {
      sshDataObj.password = password;
    }
    sshDataObj.key = null;
    sshDataObj.keyPassword = null;
    sshDataObj.keyType = null;
  } else if (effectiveAuthType === "key") {
    if (key && typeof key === "string") {
      const keyValidation = parseKeyForStorage(
        key,
        typeof keyPassword === "string" ? keyPassword : undefined,
      );
      if (!keyValidation.success) {
        sshLogger.warn("SSH key validation failed", {
          operation: "host_update",
          hostId: parseInt(hostId),
          userId,
          name,
          ip,
          port,
          error: keyValidation.error,
        });
        return {
          error: `Invalid SSH key: ${keyValidation.error || "Unable to parse key"}`,
        };
      }

      sshDataObj.key = key;
    }
    if (keyPassword !== undefined) {
      sshDataObj.keyPassword = keyPassword || null;
    }
    applyHostKeyTypeUpdate(sshDataObj, keyType);
    sshDataObj.password = password || null;
  } else if (effectiveAuthType === "credential") {
    sshDataObj.password = password || null;
    sshDataObj.key = null;
    sshDataObj.keyPassword = null;
    sshDataObj.keyType = null;
  } else if (effectiveAuthType === "agent") {
    sshDataObj.password = null;
    sshDataObj.key = null;
    sshDataObj.keyPassword = null;
    sshDataObj.keyType = null;
  } else {
    sshDataObj.password = null;
    sshDataObj.key = null;
    sshDataObj.keyPassword = null;
    sshDataObj.keyType = null;
  }

  if (validatedParentHostId !== undefined) {
    sshDataObj.parentHostId = validatedParentHostId;
  } else if (folder !== undefined) {
    // Caller is assigning a folder (including clearing it back to root)
    // without touching parentHostId -- folder placement replaces
    // parent-host placement either way.
    sshDataObj.parentHostId = null;
  }

  return { columns: sshDataObj, authType: effectiveAuthType };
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
