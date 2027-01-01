/** Whether the host a client asked for is the one this server found. */

function normalizeHostAddress(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/^\[|\]$/g, "")
    .trim()
    .toLowerCase();
}

/**
 * Whether a numeric host id resolved to a different machine than the client
 * meant. Ids from the desktop app and a sync server drift apart, and the
 * resolved row supplies the login, so a mismatch must be refused.
 */
export function hostAddressMismatch(
  clientAddress: unknown,
  resolvedAddress: unknown,
): boolean {
  const resolved = normalizeHostAddress(resolvedAddress);
  if (!resolved) return false;
  return resolved !== normalizeHostAddress(clientAddress);
}

export function resolveServerHostId(
  clientHostId: number | null,
  resolvedHost: { id?: unknown } | null,
): number | null {
  return typeof resolvedHost?.id === "number" ? resolvedHost.id : clientHostId;
}

export const HOST_ADDRESS_MISMATCH_MESSAGE =
  "Host mismatch: this server resolved the selected host to a different machine, so the connection was refused. " +
  "The host ids on this device and on the sync server have drifted apart. " +
  'Set the connection origin to "This device" for this host, or re-run a full sync, then try again.';

export const HOST_NOT_ON_THIS_SERVER_MESSAGE =
  "The server does not know this host, or it is no longer shared with you. " +
  'On a linked desktop, run a sync or set the connection origin to "This device" for this host.';

/** A shared host the user can reach but has no login for. */
export const HOST_LOGIN_REQUIRED_MESSAGE =
  "You have no login for this shared host, so the connection was refused. " +
  'Ask its owner to turn on "Share SSH authentication" for it, or pick "Set personal SSH authentication" in the host menu.';
