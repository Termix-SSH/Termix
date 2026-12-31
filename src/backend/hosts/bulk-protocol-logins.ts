/** Which of a bulk edit's sign in changes go to the RDP, VNC and other logins. */

import type { BulkEditChanges } from "../../types/bulk-edit.js";
import type { HostRow } from "../database/repositories/host-defaults-repository.js";
import type { HostPluginSettings } from "./host-settings-plugins.js";
import type { ProtocolAuthPatch } from "./protocol-auth/protocol-auth.js";
import { listHostProtocols } from "./protocol-auth/registry.js";

const enableKey = (protocolId: string) =>
  `enable${protocolId.charAt(0).toUpperCase()}${protocolId.slice(1)}`;

/**
 * A host with SSH signs in to SSH with what was picked, and its desktop
 * logins stay as they are. A host without SSH has only those logins, so they
 * get it, or the edit would change nothing it uses.
 */
export function bulkProtocolLogins(
  { credentialId, username }: BulkEditChanges,
  host: Pick<HostRow, "enableSsh">,
  settings: HostPluginSettings | undefined,
): ProtocolAuthPatch | null {
  if (host.enableSsh || (credentialId === undefined && username === undefined))
    return null;
  const login =
    credentialId === undefined
      ? { username }
      : { authType: "credential", credentialId };
  const enabled = listHostProtocols().filter(
    ({ id, pluginId }) => settings?.[pluginId]?.[enableKey(id)] === true,
  );
  return enabled.length
    ? new Map(enabled.map(({ id }) => [id, { ...login }]))
    : null;
}
